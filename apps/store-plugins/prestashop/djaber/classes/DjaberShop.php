<?php
/**
 * What Djaber may read and write in the shop. PrestaShop's own classes do the work, so its history, statistics and other
 * modules see an order of Djaber as any other.
 */
if (!defined('_PS_VERSION_')) {
    exit;
}

class DjaberShop
{
    const PAGE = 40;

    public static function version()
    {
        $m = Module::getInstanceByName('djaber');

        return 'PrestaShop ' . _PS_VERSION_ . ' · Djaber ' . $m->version;
    }

    public static function currency()
    {
        $c = new Currency((int) Configuration::get('PS_CURRENCY_DEFAULT'));

        return (string) $c->iso_code;
    }

    public static function handle($action, $in)
    {
        $ctx = Context::getContext();
        // prices are read in the default currency, as a visitor
        $ctx->currency = new Currency((int) Configuration::get('PS_CURRENCY_DEFAULT'));
        switch ($action) {
            case 'identify':
                return ['name' => (string) Configuration::get('PS_SHOP_NAME'), 'version' => self::version(), 'currency' => self::currency()];
            case 'changes':
                $c = DjaberLink::changes(isset($in['cursor']) ? $in['cursor'] : null, self::PAGE);

                return [
                    'cursor' => $c['cursor'],
                    'more' => $c['more'],
                    'products' => empty($in['products']) ? [] : self::products($c['products']),
                    'orders' => empty($in['orders']) ? [] : self::orders($c['orders']),
                ];
            case 'products':
                return ['products' => self::products((array) $in['ids'])];
            case 'orders':
                return ['orders' => self::orders((array) $in['ids'])];
            case 'snapshot':
                return self::snapshot($in);
            case 'stock':
                return ['results' => array_map([__CLASS__, 'move'], (array) $in['moves'])];
            case 'order':
                return self::putOrder((array) $in['order']);
            case 'state':
                return self::putState((int) $in['id'], (string) $in['state']);
            case 'product':
                return self::putProduct((array) $in['product']);
        }
        throw new Exception('unknown action');
    }

    private static function lang()
    {
        return (int) Configuration::get('PS_LANG_DEFAULT');
    }
    private static function shop()
    {
        return (int) Context::getContext()->shop->id;
    }
    private static function text($html)
    {
        $s = preg_replace('/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/i', "\n", (string) $html);
        $s = html_entity_decode(strip_tags($s), ENT_QUOTES, 'UTF-8');

        return trim(preg_replace("/\n\s*\n+/", "\n\n", preg_replace('/[ \t\x{00a0}]+/u', ' ', $s)));
    }
    private static function tx($fn)
    {
        $db = Db::getInstance();
        $db->execute('START TRANSACTION');
        try {
            $r = $fn();
            $db->execute('COMMIT');

            return $r;
        } catch (Throwable $e) {
            $db->execute('ROLLBACK');
            throw $e;
        }
    }

    // --- quantities -----------------------------------------------------------------------------------------------------

    /** Quantity read in the table (never from a cache), or null when the shop does not count this article. */
    private static function stock($id, $attr)
    {
        if (!Configuration::get('PS_STOCK_MANAGEMENT') || Pack::isPack((int) $id)) {
            return null;
        }
        $q = Db::getInstance()->getValue('SELECT quantity FROM `' . _DB_PREFIX_ . 'stock_available` WHERE id_product = ' . (int) $id . ' AND id_product_attribute = ' . (int) $attr . StockAvailable::addSqlShopRestriction(null, self::shop()), false);

        return $q === false || $q === null ? null : (int) $q;
    }
    private static function ids($unit)
    {
        $p = explode(':', (string) $unit);

        return [(int) $p[0], isset($p[1]) ? (int) $p[1] : 0];
    }

    /** Applies a change of quantity once: its key is written in the same transaction. */
    public static function move($m)
    {
        $unit = (string) $m['unit'];
        list($id, $attr) = self::ids($unit);
        if (self::stock($id, $attr) === null) {
            return ['unit' => $unit, 'ok' => false, 'error' => 'article without stock management'];
        }
        $t = '`' . _DB_PREFIX_ . 'djaber_moves`';
        if (Db::getInstance()->getValue('SELECT last_key FROM ' . $t . ' WHERE unit = \'' . pSQL($unit) . '\'', false) === (string) $m['key']) {
            return ['unit' => $unit, 'ok' => true];
        }
        $ok = self::tx(function () use ($id, $attr, $m, $unit, $t) {
            Db::getInstance()->executeS('SELECT quantity FROM `' . _DB_PREFIX_ . 'stock_available` WHERE id_product = ' . $id . ' FOR UPDATE', true, false);
            Db::getInstance()->execute('REPLACE INTO ' . $t . ' (unit, last_key) VALUES (\'' . pSQL($unit) . '\', \'' . pSQL((string) $m['key']) . '\')');

            return StockAvailable::updateQuantity($id, $attr, (int) $m['delta'], self::shop());
        });

        return $ok ? ['unit' => $unit, 'ok' => true] : ['unit' => $unit, 'ok' => false, 'error' => 'refused'];
    }

    private static function snapshot($in)
    {
        $stock = [];
        foreach ((array) $in['units'] as $u) {
            list($id, $attr) = self::ids($u);
            $q = self::stock($id, $attr);
            if ($q !== null) {
                $stock[$u] = $q;
            }
        }
        $taken = [];
        foreach ((array) $in['orders'] as $id) {
            $o = new Order((int) $id);
            if (Validate::isLoadedObject($o)) {
                $taken[(string) $id] = (object) self::taken($o);
            }
        }

        return ['stock' => (object) $stock, 'taken' => (object) $taken, 'behind' => DjaberLink::behind(isset($in['cursor']) ? $in['cursor'] : 0)];
    }

    /**
     * Is the order still holding its units? PrestaShop gives them back on « cancelled » and « payment error », but takes them
     * again only for some of the statuses that may follow: its history is replayed with the rules of OrderHistory.
     */
    private static function holds($id_order)
    {
        $off = [(int) Configuration::get('PS_OS_ERROR'), (int) Configuration::get('PS_OS_CANCELED')];
        $rows = Db::getInstance()->executeS('SELECT h.id_order_state AS id, s.logable FROM `' . _DB_PREFIX_ . 'order_history` h LEFT JOIN `' . _DB_PREFIX_ . 'order_state` s ON s.id_order_state = h.id_order_state WHERE h.id_order = ' . (int) $id_order . ' ORDER BY h.id_order_history', true, false) ?: [];
        $held = true;
        $old = null;
        foreach ($rows as $r) {
            $new_off = in_array((int) $r['id'], $off, true);
            if ($old === null) {
                $held = !$new_off;
            } else {
                $old_off = in_array((int) $old['id'], $off, true);
                if ($r['logable'] && !$old['logable'] && $old_off) {
                    $held = true;
                } elseif ($new_off && (!$old_off || $old['logable'])) {
                    $held = false;
                }
            }
            $old = $r;
        }

        return $held;
    }

    private static function details($id_order)
    {
        return Db::getInstance()->executeS('SELECT * FROM `' . _DB_PREFIX_ . 'order_detail` WHERE id_order = ' . (int) $id_order . ' ORDER BY id_order_detail', true, false) ?: [];
    }
    private static function lineTaken($d, $held)
    {
        return Pack::isPack((int) $d['product_id']) ? 0 : ($held ? (int) $d['product_quantity'] : 0) - (int) $d['product_quantity_reinjected'];
    }
    private static function taken($order)
    {
        $held = self::holds($order->id);
        $out = [];
        foreach (self::details($order->id) as $d) {
            $u = $d['product_id'] . ($d['product_attribute_id'] ? ':' . $d['product_attribute_id'] : '');
            $q = self::lineTaken($d, $held);
            if ($q) {
                $out[$u] = (isset($out[$u]) ? $out[$u] : 0) + $q;
            }
        }

        return $out;
    }

    // --- products -------------------------------------------------------------------------------------------------------

    private static function price($id, $attr, $reduced)
    {
        $spec = null;

        return (int) round((float) Product::getPriceStatic((int) $id, true, (int) $attr ?: null, 6, null, false, $reduced, 1, false, null, null, null, $spec, true, true, null, true));
    }

    private static function products($ids)
    {
        $out = [];
        $lang = self::lang();
        foreach (array_unique(array_map('intval', $ids)) as $id) {
            $p = new Product($id, false, $lang, self::shop());
            if (!Validate::isLoadedObject($p)) {
                continue;
            }
            $variants = [];
            foreach ($p->getAttributeCombinations($lang) as $r) {
                $a = (int) $r['id_product_attribute'];
                if (!isset($variants[$a])) {
                    $variants[$a] = ['id' => (string) $a, 'sku' => (string) $r['reference'], 'name' => '', 'attributes' => [], 'price' => self::price($id, $a, true), 'stock' => self::stock($id, $a), 'active' => true];
                }
                $variants[$a]['attributes'][$r['group_name']] = $r['attribute_name'];
            }
            foreach ($variants as &$v) {
                $v['name'] = implode(' / ', $v['attributes']);
                $v['attributes'] = (object) $v['attributes'];
            }
            unset($v);
            $images = [];
            foreach (Image::getImages($lang, $id) as $i) {
                $url = Context::getContext()->link->getImageLink($p->link_rewrite ?: 'p', $id . '-' . $i['id_image']);
                $i['cover'] ? array_unshift($images, $url) : array_push($images, $url);
            }
            $price = self::price($id, 0, true);
            $full = self::price($id, 0, false);
            $desc = self::text($p->description);
            $out[] = [
                'id' => (string) $id,
                'sku' => (string) $p->reference,
                'name' => (string) $p->name,
                'description' => $desc !== '' ? $desc : self::text($p->description_short),
                'price' => $price,
                'oldPrice' => $full > $price ? $full : null,
                'stock' => $variants ? null : self::stock($id, 0),
                'weightGrams' => (float) $p->weight > 0 ? (int) round((float) $p->weight * self::grams()) : null,
                'active' => $p->active && $p->available_for_order && $p->visibility !== 'none',
                'images' => $images,
                'variants' => array_values($variants),
            ];
        }

        return $out;
    }
    private static function grams()
    {
        $u = Tools::strtolower((string) Configuration::get('PS_WEIGHT_UNIT'));

        return $u === 'g' ? 1 : ($u === 'lb' || $u === 'lbs' ? 453.592 : 1000);
    }

    // --- orders ---------------------------------------------------------------------------------------------------------

    private static function osId($k)
    {
        return (int) Configuration::get($k);
    }
    private static function openState()
    {
        foreach (['PS_OS_COD_VALIDATION', 'PS_OS_PREPARATION'] as $k) {
            $s = new OrderState(self::osId($k));
            if (Validate::isLoadedObject($s) && !$s->deleted) {
                return (int) $s->id;
            }
        }

        return self::osId('PS_OS_PAYMENT');
    }
    private static function state($order)
    {
        $map = [
            self::osId('PS_OS_CANCELED') => 'cancelled',
            self::osId('PS_OS_ERROR') => 'cancelled',
            self::osId('PS_OS_REFUND') => 'returned',
            self::osId('PS_OS_DELIVERED') => 'delivered',
            self::osId('PS_OS_SHIPPING') => 'shipped',
            self::osId('PS_OS_PREPARATION') => 'preparing',
        ];
        $id = (int) $order->current_state;
        if (isset($map[$id])) {
            return $map[$id];
        }
        // a status the merchant added: « shipped » is ticked on it or not
        $s = new OrderState($id);

        return $s->shipped ? 'shipped' : 'open';
    }

    private static function orders($ids)
    {
        $out = [];
        foreach (array_unique(array_map('intval', $ids)) as $id) {
            $o = new Order($id);
            if (!Validate::isLoadedObject($o) || !$o->current_state || (int) $o->id_shop !== self::shop()) {
                continue;
            }
            $djaber = Db::getInstance()->getValue('SELECT djaber_id FROM `' . _DB_PREFIX_ . 'djaber_orders` WHERE order_id = ' . $id, false);
            $customer = new Customer((int) $o->id_customer);
            $a = new Address((int) $o->id_address_delivery);
            $b = new Address((int) $o->id_address_invoice);
            $held = self::holds($id);
            $lines = [];
            $goods = 0;
            foreach (self::details($id) as $d) {
                $q = (int) $d['product_quantity'] - (int) $d['product_quantity_refunded'] - (int) $d['product_quantity_return'];
                $total = (int) round((float) $d['unit_price_tax_incl'] * $q);
                $goods += $total;
                $lines[] = [
                    'productId' => (string) $d['product_id'],
                    'variantId' => $d['product_attribute_id'] ? (string) $d['product_attribute_id'] : null,
                    'sku' => (string) $d['product_reference'],
                    'name' => (string) $d['product_name'],
                    'quantity' => $q,
                    'total' => $total,
                    'taken' => self::lineTaken($d, $held),
                ];
            }
            // a voucher of the shop lowers the lines, so that the total is the one the customer accepted
            $cut = min((int) round((float) $o->total_discounts_tax_incl), $goods);
            for ($i = count($lines) - 1; $i >= 0 && $cut > 0; --$i) {
                $part = min($cut, $lines[$i]['total']);
                $lines[$i]['total'] -= $part;
                $cut -= $part;
            }
            $state = $a->id_state ? new State((int) $a->id_state) : null;
            $os = new OrderState((int) $o->current_state);
            $note = Db::getInstance()->getValue('SELECT cm.message FROM `' . _DB_PREFIX_ . 'customer_thread` ct JOIN `' . _DB_PREFIX_ . 'customer_message` cm USING (id_customer_thread) WHERE ct.id_order = ' . $id . ' AND cm.id_employee = 0 AND cm.private = 0 ORDER BY cm.id_customer_message', false);
            $name = trim($a->firstname . ' ' . $a->lastname);
            $out[] = [
                'id' => (string) $id,
                'number' => (string) $o->reference,
                'state' => self::state($o),
                'createdAt' => gmdate('Y-m-d\TH:i:s\Z', strtotime($o->date_add)),
                'currency' => (string) (new Currency((int) $o->id_currency))->iso_code,
                'client' => ['name' => $name !== '' ? $name : trim($customer->firstname . ' ' . $customer->lastname), 'phone' => (string) ($a->phone_mobile ?: $a->phone ?: $b->phone_mobile ?: $b->phone), 'email' => (string) $customer->email],
                'address' => ['wilaya' => $state ? (string) $state->name : '', 'commune' => (string) $a->city, 'street' => trim($a->address1 . ' ' . $a->address2)],
                'shipping' => (int) round((float) $o->total_shipping_tax_incl + (float) $o->total_wrapping_tax_incl),
                'paid' => (bool) $os->paid && $o->module !== 'ps_cashondelivery' && !$os->shipped,
                'note' => html_entity_decode((string) $note, ENT_QUOTES, 'UTF-8'),
                'lines' => $lines,
                'djaberId' => $djaber ? (string) $djaber : null,
            ];
        }

        return $out;
    }

    /** PrestaShop refuses many characters in a name or an address: they are left out. */
    private static function clean($s, $kind, $max)
    {
        $bad = ['name' => '/[0-9!<>,;?=+()@#"°{}_$%:¤|]/u', 'address' => '/[!<>?=+@{}_$%\r\n]/u', 'city' => '/[!<>;?=+@#"°{}_$%]/u', 'catalog' => '/[<>;=#{}]/u', 'message' => '/[<>{}]/u'];

        return Tools::substr(trim(preg_replace('/\s+/u', ' ', preg_replace($bad[$kind], ' ', (string) $s))), 0, $max);
    }
    private static function must($ok, $what)
    {
        if (!$ok) {
            throw new Exception($what . ': ' . (Db::getInstance()->getMsgError() ?: 'refused'));
        }
    }

    private static function customer($o)
    {
        $email = !empty($o['client']['email']) && Validate::isEmail($o['client']['email']) ? $o['client']['email'] : 'client' . preg_replace('/\D/', '', $o['client']['phone']) . '@djaber.invalid';
        $id = (int) Db::getInstance()->getValue('SELECT id_customer FROM `' . _DB_PREFIX_ . 'customer` WHERE email = \'' . pSQL($email) . '\' AND deleted = 0' . Shop::addSqlRestriction(Shop::SHARE_CUSTOMER) . ' ORDER BY is_guest, id_customer', false);
        if ($id) {
            return new Customer($id);
        }
        $c = new Customer();
        $name = self::clean($o['client']['name'], 'name', 200) ?: 'Client';
        $parts = explode(' ', $name, 2);
        $c->firstname = $parts[0];
        $c->lastname = isset($parts[1]) ? $parts[1] : $parts[0];
        $c->email = $email;
        $c->is_guest = 1;
        $c->passwd = Tools::hash(Tools::passwdGen(20));
        $c->id_default_group = (int) Configuration::get('PS_GUEST_GROUP');
        $c->active = 1;
        self::must($c->add(), 'customer');
        $c->addGroups([(int) $c->id_default_group]);

        return $c;
    }
    private static function address($o, $id_customer)
    {
        $a = new Address();
        $name = self::clean($o['client']['name'], 'name', 200) ?: 'Client';
        $parts = explode(' ', $name, 2);
        $a->id_customer = $id_customer;
        $a->alias = 'Djaber';
        $a->firstname = $parts[0];
        $a->lastname = isset($parts[1]) ? $parts[1] : $parts[0];
        $a->id_country = (int) Country::getByIso('DZ') ?: (int) Configuration::get('PS_COUNTRY_DEFAULT');
        $wilaya = self::clean($o['address']['wilaya'], 'city', 64);
        if ($wilaya !== '' && Country::containsStates($a->id_country)) {
            $a->id_state = (int) State::getIdByName($wilaya);
        }
        $a->city = self::clean($o['address']['commune'], 'city', 64) ?: ($wilaya ?: '-');
        $a->address1 = self::clean((empty($o['address']['stopdesk']) ? '' : 'Bureau : ') . $o['address']['street'], 'address', 128) ?: $a->city;
        $a->address2 = $wilaya !== '' ? 'Wilaya : ' . $wilaya : '';
        $a->phone = preg_replace('/[^+0-9. ()\/-]/', '', (string) $o['client']['phone']);
        $a->phone_mobile = $a->phone;
        self::must($a->add(), 'address');

        return $a;
    }
    private static function carrier()
    {
        $id = (int) Configuration::get('PS_CARRIER_DEFAULT');
        $c = Carrier::getCarrierByReference((int) (new Carrier($id))->id_reference);

        return $c ? (int) $c->id : $id;
    }

    /** Writes the lines and totals of the order; `$held`: its units leave the shelf. */
    private static function lines($order, $o, $held)
    {
        $goods = 0;
        foreach ($o['lines'] as $l) {
            $id = (int) $l['productId'];
            $attr = (int) $l['variantId'];
            $q = (int) $l['quantity'];
            $p = new Product($id, false, self::lang(), self::shop());
            $unit = $l['total'] / max(1, $q);
            $d = new OrderDetail();
            $d->id_order = (int) $order->id;
            $d->id_order_invoice = (int) Db::getInstance()->getValue('SELECT id_order_invoice FROM `' . _DB_PREFIX_ . 'order_invoice` WHERE id_order = ' . (int) $order->id, false);
            $d->id_shop = (int) $order->id_shop;
            $d->id_warehouse = 0;
            $d->product_id = $id;
            $d->product_attribute_id = $attr;
            $d->product_name = self::clean($l['name'], 'catalog', 250);
            $d->product_reference = (string) $l['sku'];
            $d->product_quantity = $q;
            $d->product_quantity_in_stock = min($q, max(0, (int) self::stock($id, $attr)));
            $d->product_price = $unit;
            $d->original_product_price = $unit;
            $d->unit_price_tax_incl = $unit;
            $d->unit_price_tax_excl = $unit;
            $d->total_price_tax_incl = $l['total'];
            $d->total_price_tax_excl = $l['total'];
            $d->product_weight = (float) $p->weight;
            $d->tax_computation_method = 0;
            $d->id_tax_rules_group = 0;
            self::must($d->add(), 'line');
            if ($held && !Pack::isPack($id)) {
                StockAvailable::updateQuantity($id, $attr, -$q, (int) $order->id_shop);
            }
            $goods += $l['total'];
        }
        $order->total_products = $order->total_products_wt = $goods;
        $order->total_shipping = $order->total_shipping_tax_incl = $order->total_shipping_tax_excl = (float) $o['shipping'];
        $order->total_discounts = $order->total_discounts_tax_incl = $order->total_discounts_tax_excl = (float) $o['discount'];
        $order->total_paid = $order->total_paid_tax_incl = $order->total_paid_tax_excl = max(0, $goods + $o['shipping'] - $o['discount']);
    }

    private static function answer($order)
    {
        return ['id' => (string) $order->id, 'number' => (string) $order->reference, 'state' => self::state($order)];
    }

    private static function putOrder($o)
    {
        $t = '`' . _DB_PREFIX_ . 'djaber_orders`';
        $id = (int) Db::getInstance()->getValue('SELECT order_id FROM ' . $t . ' WHERE djaber_id = \'' . pSQL($o['djaberId']) . '\'', false);
        if ($id) {
            $order = new Order($id);
            self::must(Validate::isLoadedObject($order), 'order');
            if (!in_array(self::state($order), ['open', 'preparing'], true)) {
                return self::answer($order);
            }

            return self::tx(function () use ($order, $o) {
                $held = self::holds($order->id);
                foreach (self::details($order->id) as $d) {
                    $q = self::lineTaken($d, $held);
                    if ($q) {
                        StockAvailable::updateQuantity((int) $d['product_id'], (int) $d['product_attribute_id'], $q, (int) $order->id_shop);
                    }
                    (new OrderDetail((int) $d['id_order_detail']))->delete();
                }
                $a = self::address($o, (int) $order->id_customer);
                $order->id_address_delivery = $order->id_address_invoice = (int) $a->id;
                self::lines($order, $o, $held);
                self::must($order->update(), 'order');
                Db::getInstance()->execute('UPDATE `' . _DB_PREFIX_ . 'order_carrier` SET shipping_cost_tax_excl = ' . (float) $o['shipping'] . ', shipping_cost_tax_incl = ' . (float) $o['shipping'] . ' WHERE id_order = ' . (int) $order->id);

                return self::answer($order);
            });
        }

        return self::tx(function () use ($o, $t) {
            $ctx = Context::getContext();
            $c = self::customer($o);
            $a = self::address($o, (int) $c->id);
            $cart = new Cart();
            $cart->id_customer = (int) $c->id;
            $cart->id_address_delivery = $cart->id_address_invoice = (int) $a->id;
            $cart->id_currency = (int) $ctx->currency->id;
            $cart->id_lang = self::lang();
            $cart->id_carrier = self::carrier();
            $cart->id_shop = self::shop();
            $cart->id_shop_group = (int) $ctx->shop->id_shop_group;
            $cart->secure_key = $c->secure_key;
            self::must($cart->add(), 'cart');
            foreach ($o['lines'] as $l) {
                Db::getInstance()->insert('cart_product', ['id_cart' => (int) $cart->id, 'id_product' => (int) $l['productId'], 'id_product_attribute' => (int) $l['variantId'], 'id_address_delivery' => (int) $a->id, 'id_shop' => self::shop(), 'quantity' => (int) $l['quantity'], 'date_add' => date('Y-m-d H:i:s')], false, true, Db::ON_DUPLICATE_KEY);
            }

            $order = new Order();
            $order->reference = Order::generateReference();
            $order->id_customer = (int) $c->id;
            $order->id_address_delivery = $order->id_address_invoice = (int) $a->id;
            $order->id_cart = (int) $cart->id;
            $order->id_currency = (int) $ctx->currency->id;
            $order->conversion_rate = 1;
            $order->id_lang = self::lang();
            $order->id_shop = self::shop();
            $order->id_shop_group = (int) $ctx->shop->id_shop_group;
            $order->id_carrier = (int) $cart->id_carrier;
            $order->secure_key = $c->secure_key;
            $order->payment = empty($o['paid']) ? 'Paiement à la livraison (Djaber)' : 'Payée (Djaber)';
            $order->module = 'djaber';
            $order->current_state = 0;
            $order->total_paid_real = 0;
            $order->round_mode = (int) Configuration::get('PS_PRICE_ROUND_MODE');
            $order->round_type = (int) Configuration::get('PS_ROUND_TYPE');
            $order->invoice_date = '0000-00-00 00:00:00';
            $order->delivery_date = '0000-00-00 00:00:00';
            // totals first: PrestaShop refuses an order without them
            $order->total_products = $order->total_products_wt = 0;
            $order->total_paid = $order->total_paid_tax_incl = $order->total_paid_tax_excl = 0;
            self::must($order->add(), 'order');
            Db::getInstance()->execute('REPLACE INTO ' . $t . ' (djaber_id, order_id) VALUES (\'' . pSQL($o['djaberId']) . '\', ' . (int) $order->id . ')');
            self::lines($order, $o, true);
            self::must($order->update(), 'order');
            $oc = new OrderCarrier();
            $oc->id_order = (int) $order->id;
            $oc->id_carrier = (int) $order->id_carrier;
            $oc->weight = (float) $order->getTotalWeight();
            $oc->shipping_cost_tax_excl = $oc->shipping_cost_tax_incl = (float) $o['shipping'];
            $oc->add();
            self::history($order, self::openState());
            self::note($order, 'Commande Djaber ' . $o['number'] . ($o['note'] !== '' ? "\n" . $o['note'] : ''));

            return self::answer(new Order((int) $order->id));
        });
    }

    private static function history($order, $state)
    {
        $h = new OrderHistory();
        $h->id_order = (int) $order->id;
        $h->id_employee = 0;
        $h->changeIdOrderState((int) $state, $order, true);
        self::must($h->add(), 'status');
    }

    /** Private message on the order page. */
    private static function note($order, $text)
    {
        $c = new Customer((int) $order->id_customer);
        $th = new CustomerThread();
        $th->id_contact = 0;
        $th->id_customer = (int) $c->id;
        $th->id_shop = (int) $order->id_shop;
        $th->id_order = (int) $order->id;
        $th->id_lang = (int) $order->id_lang;
        $th->email = $c->email;
        $th->status = 'closed';
        $th->token = Tools::passwdGen(12);
        if (!$th->add()) {
            return;
        }
        $m = new CustomerMessage();
        $m->id_customer_thread = (int) $th->id;
        $m->id_employee = (int) Db::getInstance()->getValue('SELECT MIN(id_employee) FROM `' . _DB_PREFIX_ . 'employee` WHERE active = 1', false);
        $m->message = Tools::substr(preg_replace('/[<>{}]/', ' ', $text), 0, 1500);
        $m->private = 1;
        $m->add();
    }

    private static function putState($id, $state)
    {
        $order = new Order($id);
        self::must(Validate::isLoadedObject($order), 'order');
        if (self::state($order) !== $state) {
            $to = ['preparing' => 'PS_OS_PREPARATION', 'shipped' => 'PS_OS_SHIPPING', 'delivered' => 'PS_OS_DELIVERED', 'cancelled' => 'PS_OS_CANCELED', 'returned' => 'PS_OS_REFUND'];
            self::history($order, isset($to[$state]) ? self::osId($to[$state]) : self::openState());
            $order = new Order($id);
        }

        return ['state' => self::state($order)];
    }

    // --- products of Djaber ---------------------------------------------------------------------------------------------

    private static function every($value)
    {
        $out = [];
        foreach (Language::getIDs(false) as $l) {
            $out[$l] = $value;
        }

        return $out;
    }
    /** `$old` crossed out, `$price` paid. */
    private static function setPrice($p, $price, $old)
    {
        $p->price = $old ? $old : $price;
        self::must($p->update(), 'product');
        $where = 'id_product = ' . (int) $p->id . ' AND id_product_attribute = 0 AND id_customer = 0 AND id_group = 0 AND id_country = 0 AND id_cart = 0 AND from_quantity <= 1';
        foreach (Db::getInstance()->executeS('SELECT id_specific_price FROM `' . _DB_PREFIX_ . 'specific_price` WHERE ' . $where, true, false) ?: [] as $r) {
            (new SpecificPrice((int) $r['id_specific_price']))->delete();
        }
        if ($old) {
            $s = new SpecificPrice();
            $s->id_product = (int) $p->id;
            $s->id_product_attribute = 0;
            $s->id_shop = $s->id_shop_group = $s->id_currency = $s->id_country = $s->id_group = $s->id_customer = $s->id_cart = 0;
            $s->price = -1;
            $s->from_quantity = 1;
            $s->reduction = $old - $price;
            $s->reduction_type = 'amount';
            $s->reduction_tax = 1;
            $s->from = $s->to = '0000-00-00 00:00:00';
            $s->add();
        }
    }
    private static function known($djaber, $id = null)
    {
        $t = '`' . _DB_PREFIX_ . 'djaber_products`';
        if ($id) {
            Db::getInstance()->execute('REPLACE INTO ' . $t . ' (djaber_id, object_id) VALUES (\'' . pSQL($djaber) . '\', ' . (int) $id . ')');
        }

        return $id ? (int) $id : (int) Db::getInstance()->getValue('SELECT object_id FROM ' . $t . ' WHERE djaber_id = \'' . pSQL($djaber) . '\'', false);
    }
    private static function attribute($name)
    {
        $lang = self::lang();
        $db = Db::getInstance();
        $g = (int) $db->getValue('SELECT id_attribute_group FROM `' . _DB_PREFIX_ . 'attribute_group_lang` WHERE id_lang = ' . $lang . ' AND name = \'Variante\'', false);
        if (!$g) {
            $x = new AttributeGroup();
            $x->group_type = 'select';
            $x->name = $x->public_name = self::every('Variante');
            self::must($x->add(), 'attribute');
            $g = (int) $x->id;
        }
        $name = self::clean($name, 'catalog', 120) ?: '-';
        $a = (int) $db->getValue('SELECT a.id_attribute FROM `' . _DB_PREFIX_ . 'attribute` a JOIN `' . _DB_PREFIX_ . 'attribute_lang` l USING (id_attribute) WHERE a.id_attribute_group = ' . $g . ' AND l.id_lang = ' . $lang . ' AND l.name = \'' . pSQL($name) . '\'', false);
        if (!$a) {
            $class = class_exists('ProductAttribute') ? 'ProductAttribute' : 'Attribute';
            $x = new $class();
            $x->id_attribute_group = $g;
            $x->name = self::every($name);
            self::must($x->add(), 'attribute');
            $a = (int) $x->id;
        }

        return $a;
    }

    private static function putProduct($in)
    {
        $name = self::clean($in['name'], 'catalog', 128) ?: 'Produit';
        $desc = '<p>' . nl2br(htmlspecialchars((string) $in['description'], ENT_QUOTES, 'UTF-8')) . '</p>';
        $many = !empty($in['variants']);
        if (!empty($in['externalId'])) {
            $p = new Product((int) $in['externalId']);
            self::must(Validate::isLoadedObject($p), 'product');
            $p->name[self::lang()] = $name;
            if (self::text($p->description[self::lang()]) !== $in['description']) {
                $p->description[self::lang()] = $desc;
            }
            if (!$many) {
                self::setPrice($p, $in['price'], $in['oldPrice']);
            } else {
                self::must($p->update(), 'product');
                foreach ($in['variants'] as $v) {
                    $now = self::price($p->id, (int) $v['externalId'], true);
                    if ($now !== (int) $v['price']) {
                        $c = new Combination((int) $v['externalId']);
                        $c->price = (float) $c->price + $v['price'] - $now;
                        self::must($c->update(), 'variant');
                    }
                }
            }

            return ['id' => (string) $p->id, 'variants' => (object) []];
        }

        return self::tx(function () use ($in, $name, $desc, $many) {
            // sent once already (the answer was lost)
            $id = self::known($in['djaberId']);
            if ($id && !Validate::isLoadedObject(new Product($id))) {
                $id = 0;
            }
            if (!$id) {
                $p = new Product();
                $p->name = self::every($name);
                $p->link_rewrite = self::every(Tools::str2url($name) ?: 'produit');
                $p->description = self::every($desc);
                $p->reference = Validate::isReference($in['sku']) ? Tools::substr($in['sku'], 0, 64) : '';
                $p->price = $many ? $in['price'] : ($in['oldPrice'] ?: $in['price']);
                $p->id_tax_rules_group = 0;
                $p->weight = $in['weightGrams'] ? $in['weightGrams'] / self::grams() : 0;
                $p->id_category_default = (int) Configuration::get('PS_HOME_CATEGORY');
                $p->active = 1;
                $p->state = 1;
                $p->minimal_quantity = 1;
                if (property_exists('Product', 'product_type')) {
                    $p->product_type = $many ? 'combinations' : 'standard';
                }
                self::must($p->add(), 'product');
                $p->addToCategories([(int) $p->id_category_default]);
                $id = self::known($in['djaberId'], $p->id);
                if (!$many && $in['oldPrice']) {
                    self::setPrice($p, $in['price'], $in['oldPrice']);
                }
                self::pictures($p, (array) $in['images'], $name);
            }
            $map = [];
            foreach ((array) $in['variants'] as $i => $v) {
                $c = self::known($v['djaberId']);
                if (!$c) {
                    $x = new Combination();
                    $x->id_product = $id;
                    $x->reference = Validate::isReference($v['sku']) ? Tools::substr($v['sku'], 0, 64) : '';
                    $x->price = $v['price'] - $in['price'];
                    $x->minimal_quantity = 1;
                    $x->default_on = $i === 0 ? 1 : null;
                    self::must($x->add(), 'variant');
                    $x->setAttributes([self::attribute($v['name'])]);
                    StockAvailable::setQuantity($id, (int) $x->id, 0, self::shop(), false);
                    $c = self::known($v['djaberId'], $x->id);
                }
                $map[$v['djaberId']] = (string) $c;
            }
            if ($many) {
                Product::updateDefaultAttribute($id);
            }

            return ['id' => (string) $id, 'variants' => (object) $map];
        });
    }

    /** A picture that cannot be copied never blocks its product. */
    private static function pictures($p, $urls, $name)
    {
        $cover = true;
        foreach (array_slice($urls, 0, 5) as $url) {
            $tmp = tempnam(_PS_TMP_IMG_DIR_, 'djaber');
            $image = null;
            try {
                $h = curl_init($url);
                curl_setopt_array($h, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
                $body = curl_exec($h);
                $ok = curl_getinfo($h, CURLINFO_HTTP_CODE) === 200 && $body && file_put_contents($tmp, $body) && @getimagesize($tmp);
                curl_close($h);
                if (!$ok) {
                    continue;
                }
                $image = new Image();
                $image->id_product = (int) $p->id;
                $image->position = Image::getHighestPosition($p->id) + 1;
                $image->cover = $cover ? 1 : null;
                $image->legend = self::every($name);
                if (!$image->add()) {
                    continue;
                }
                $path = $image->getPathForCreation();
                if (!ImageManager::resize($tmp, $path . '.jpg')) {
                    $image->delete();
                    continue;
                }
                foreach (ImageType::getImagesTypes('products') as $type) {
                    ImageManager::resize($tmp, $path . '-' . stripslashes($type['name']) . '.jpg', (int) $type['width'], (int) $type['height']);
                }
                $cover = false;
            } catch (Exception $e) {
                PrestaShopLogger::addLog('Djaber image: ' . $e->getMessage(), 2);
            } finally {
                @unlink($tmp);
            }
        }
    }
}
