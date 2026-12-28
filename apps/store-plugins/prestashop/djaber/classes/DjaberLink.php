<?php
/**
 * The link with Djaber: the key, the signed calls both ways and the list of what changed here.
 * Djaber reads and writes through one address (controller « call »), each call signed with the key of the connection.
 * The shop itself only says « something changed » (ring): nothing else leaves it on its own.
 */
if (!defined('_PS_VERSION_')) {
    exit;
}

class DjaberLink
{
    const TOLERANCE = 900;

    /** True while Djaber itself is changing the shop: no ring back, no e-mail to the customer. */
    public static $byDjaber = false;
    private static $ring = false;
    private static $armed = false;

    public static function createTables()
    {
        $engine = ' ENGINE=' . _MYSQL_ENGINE_ . ' DEFAULT CHARSET=utf8mb4';
        $db = Db::getInstance();

        return $db->execute('CREATE TABLE IF NOT EXISTS `' . _DB_PREFIX_ . 'djaber_changes` (`id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, `kind` VARCHAR(10) NOT NULL, `object_id` INT UNSIGNED NOT NULL, `at` INT UNSIGNED NOT NULL, PRIMARY KEY (`id`), KEY `object` (`kind`,`object_id`))' . $engine)
            && $db->execute('CREATE TABLE IF NOT EXISTS `' . _DB_PREFIX_ . 'djaber_orders` (`djaber_id` CHAR(36) NOT NULL, `order_id` INT UNSIGNED NOT NULL, PRIMARY KEY (`djaber_id`), KEY `order_id` (`order_id`))' . $engine)
            && $db->execute('CREATE TABLE IF NOT EXISTS `' . _DB_PREFIX_ . 'djaber_products` (`djaber_id` CHAR(36) NOT NULL, `object_id` INT UNSIGNED NOT NULL, PRIMARY KEY (`djaber_id`))' . $engine)
            && $db->execute('CREATE TABLE IF NOT EXISTS `' . _DB_PREFIX_ . 'djaber_moves` (`unit` VARCHAR(40) NOT NULL, `last_key` VARCHAR(60) NOT NULL, PRIMARY KEY (`unit`))' . $engine);
    }

    public static function dropTables()
    {
        foreach (['changes', 'orders', 'products', 'moves'] as $t) {
            Db::getInstance()->execute('DROP TABLE IF EXISTS `' . _DB_PREFIX_ . 'djaber_' . $t . '`');
        }
    }

    // --- what changed ---------------------------------------------------------------------------------------------------

    public static function mark($kind, $id)
    {
        $id = (int) $id;
        if (!$id || !self::connection()) {
            return;
        }
        $db = Db::getInstance();
        $db->execute('DELETE FROM `' . _DB_PREFIX_ . 'djaber_changes` WHERE kind = \'' . pSQL($kind) . '\' AND object_id = ' . $id);
        $db->execute('INSERT INTO `' . _DB_PREFIX_ . 'djaber_changes` (kind, object_id, at) VALUES (\'' . pSQL($kind) . '\', ' . $id . ', ' . time() . ')');
        self::ringLater();
    }

    /** Changes after the cursor; the orders of the last minutes are given again (one saved late is never missed). */
    public static function changes($cursor, $limit)
    {
        $db = Db::getInstance();
        $t = '`' . _DB_PREFIX_ . 'djaber_changes`';
        if ($cursor === null) {
            $db->execute('DELETE FROM ' . $t . ' WHERE kind = \'product\'');
            $db->execute('INSERT INTO ' . $t . ' (kind, object_id, at) SELECT \'product\', p.id_product, ' . time() . ' FROM `' . _DB_PREFIX_ . 'product` p' . Shop::addSqlAssociation('product', 'p') . ' WHERE product_shop.active = 1 ORDER BY p.id_product');
        }
        $seen = (int) $cursor;
        $rows = $db->executeS('SELECT id, kind, object_id FROM ' . $t . ' WHERE id > ' . $seen . ' ORDER BY id LIMIT ' . ($limit + 1), true, false) ?: [];
        $more = count($rows) > $limit;
        $out = ['product' => [], 'order' => []];
        foreach (array_slice($rows, 0, $limit) as $r) {
            $out[$r['kind']][] = (int) $r['object_id'];
            $seen = max($seen, (int) $r['id']);
        }
        if (!$more) {
            foreach ($db->executeS('SELECT object_id FROM ' . $t . ' WHERE kind = \'order\' AND at > ' . (time() - 120) . ' ORDER BY id DESC LIMIT 20', true, false) ?: [] as $r) {
                $out['order'][] = (int) $r['object_id'];
            }
        }

        return ['cursor' => (string) $seen, 'more' => $more, 'products' => $out['product'], 'orders' => array_values(array_unique($out['order']))];
    }

    public static function behind($cursor)
    {
        return (bool) Db::getInstance()->getValue('SELECT 1 FROM `' . _DB_PREFIX_ . 'djaber_changes` WHERE kind = \'order\' AND id > ' . (int) $cursor, false);
    }

    // --- the key --------------------------------------------------------------------------------------------------------

    public static function save($c)
    {
        Configuration::updateValue('DJABER_CONNECTION', base64_encode(json_encode($c)));
    }

    /** ['u' => address of Djaber, 'c' => connection, 's' => secret] or null. */
    public static function connection()
    {
        $c = json_decode((string) base64_decode((string) Configuration::get('DJABER_CONNECTION')), true);

        return is_array($c) && !empty($c['s']) ? $c : null;
    }

    public static function readKey($key)
    {
        $key = trim((string) $key);
        if (strpos($key, 'DJ1.') !== 0) {
            return null;
        }
        $c = json_decode((string) base64_decode(strtr(substr($key, 4), '-_', '+/')), true);

        return is_array($c) && !empty($c['u']) && !empty($c['c']) && !empty($c['s']) && preg_match('#^https?://#', $c['u']) ? ['u' => (string) $c['u'], 'c' => (string) $c['c'], 's' => (string) $c['s']] : null;
    }

    public static function verify($body, $header)
    {
        $c = self::connection();
        if (!$c || !preg_match('/^t=(\d+),v1=([0-9a-f]{64})$/', (string) $header, $m)) {
            return false;
        }

        return abs(time() + (int) Configuration::get('DJABER_CLOCK') - (int) $m[1]) <= self::TOLERANCE && hash_equals(hash_hmac('sha256', $m[1] . '.' . $body, $c['s']), $m[2]);
    }

    // --- shop → Djaber --------------------------------------------------------------------------------------------------

    private static function post($c, $path, $data, $timeout)
    {
        $body = json_encode($data);
        $time = time() + (int) Configuration::get('DJABER_CLOCK');
        $date = 0;
        $h = curl_init(rtrim($c['u'], '/') . '/api/v1/store-sync/' . $path);
        curl_setopt_array($h, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Djaber-Connection: ' . $c['c'], 'X-Djaber-Signature: t=' . $time . ',v1=' . hash_hmac('sha256', $time . '.' . $body, $c['s'])],
            CURLOPT_HEADERFUNCTION => function ($h, $line) use (&$date) {
                if (stripos($line, 'date:') === 0) {
                    $date = (int) strtotime(trim(substr($line, 5)));
                }

                return strlen($line);
            },
        ]);
        $text = curl_exec($h);
        $r = ['status' => (int) curl_getinfo($h, CURLINFO_HTTP_CODE), 'error' => curl_error($h), 'json' => json_decode((string) $text, true), 'date' => $date];
        curl_close($h);

        return $r;
    }

    /** Presents the shop to Djaber with the key pasted by the merchant. Returns true or the message to show. */
    public static function hello($c)
    {
        $data = ['url' => Context::getContext()->link->getModuleLink('djaber', 'call'), 'name' => (string) Configuration::get('PS_SHOP_NAME'), 'version' => DjaberShop::version(), 'currency' => DjaberShop::currency()];
        $r = self::post($c, 'hello', $data, 20);
        if ($r['status'] === 401 && $r['date'] && abs($r['date'] - time()) > 120) {
            // a server whose clock is wrong: Djaber's time is used from now on
            Configuration::updateValue('DJABER_CLOCK', $r['date'] - time());
            $r = self::post($c, 'hello', $data, 20);
        }
        if ($r['status'] === 200) {
            return true;
        }
        if (!$r['status']) {
            return DjaberTexts::get('unreachable') . ' ' . $r['error'];
        }

        return isset($r['json']['error']['message']) ? $r['json']['error']['message'] : DjaberTexts::get('refused');
    }

    public static function ringLater()
    {
        if (self::$byDjaber || !self::connection()) {
            return;
        }
        self::$ring = true;
        if (!self::$armed) {
            self::$armed = true;
            register_shutdown_function([__CLASS__, 'ringNow']);
        }
    }

    public static function ringNow()
    {
        $c = self::connection();
        if (!self::$ring || !$c) {
            return;
        }
        self::$ring = false;
        if (function_exists('fastcgi_finish_request')) {
            // the page is already with the customer
            fastcgi_finish_request();
        }
        self::post($c, 'ring', ['at' => time()], 2);
    }
}
