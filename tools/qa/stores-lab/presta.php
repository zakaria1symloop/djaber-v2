<?php
// Acts in a REAL PrestaShop test shop (never a merchant's): php presta.php <prestashop folder> <op> '<json>'
[$_, $root, $op, $json] = $argv + [null, null, null, '{}'];
$a = json_decode($json, true) ?: [];
$_SERVER += ['HTTP_HOST' => 'localhost:8092', 'REQUEST_URI' => '/', 'REMOTE_ADDR' => '127.0.0.1', 'REQUEST_METHOD' => 'GET'];
error_reporting(E_ERROR);
ob_start();
define('_PS_ADMIN_DIR_', $root . '/admin-lab');
require $root . '/config/config.inc.php';
global $kernel;
if (!$kernel) { require_once _PS_ROOT_DIR_ . '/app/AppKernel.php'; $kernel = class_exists('AdminKernel') ? new AdminKernel('prod', false) : new AppKernel('prod', false); $kernel->boot(); }
$ctx = Context::getContext(); $ctx->currency = new Currency((int) Configuration::get('PS_CURRENCY_DEFAULT')); Shop::setContext(Shop::CONTEXT_SHOP, 1); $ctx->shop = new Shop(1); $ctx->employee = new Employee(1);
Module::getInstanceByName('djaber');
$db = Db::getInstance(); $lang = (int) Configuration::get('PS_LANG_DEFAULT');
$by = function ($sku) use ($db) {
  $r = $db->getRow('SELECT id_product, id_product_attribute FROM ' . _DB_PREFIX_ . 'product_attribute WHERE reference=\'' . pSQL($sku) . '\'', false);
  if ($r) return [(int) $r['id_product'], (int) $r['id_product_attribute']];
  $id = (int) $db->getValue('SELECT id_product FROM ' . _DB_PREFIX_ . 'product WHERE reference=\'' . pSQL($sku) . '\'', false);
  return $id ? [$id, 0] : null;
};
$out = null;
try {
switch ($op) {
  case 'connect': $c = DjaberLink::readKey($a['key']); DjaberLink::save($c); $out = DjaberLink::hello($c); break;
  case 'disconnect': Configuration::deleteByName('DJABER_CONNECTION'); $out = true; break;
  case 'link': // address of the module's page for the test employee
    $out = ['url' => 'http://localhost:8092/admin-lab/index.php?controller=AdminModules&configure=djaber&token=' . Tools::getAdminToken('AdminModules' . (int) Tab::getIdFromClassName('AdminModules') . 1), 'email' => $ctx->employee->email]; break;
  case 'only': // keeps the demo catalogue out of the way
    $db->execute('UPDATE ' . _DB_PREFIX_ . 'product SET active=0 WHERE reference NOT LIKE \'' . pSQL($a['like']) . '\''); $db->execute('UPDATE ' . _DB_PREFIX_ . 'product_shop s JOIN ' . _DB_PREFIX_ . 'product p USING(id_product) SET s.active=p.active'); $out = true; break;
  case 'article':
    $k = $by($a['sku']); $p = $k ? new Product($k[0]) : new Product();
    if (!$k) { $p->reference = $a['sku']; $p->id_category_default = (int) Configuration::get('PS_HOME_CATEGORY'); $p->active = 1; $p->state = 1; $p->id_tax_rules_group = 0; $p->price = 0; $p->product_type = empty($a['variants']) ? 'standard' : 'combinations'; }
    foreach (Language::getIDs(false) as $l) { if (isset($a['name'])) { $p->name[$l] = $a['name']; $p->link_rewrite[$l] = Tools::str2url($a['name']); } }
    if (isset($a['price'])) $p->price = $a['price'];
    $p->active = 1;
    $k ? $p->update() : ($p->add() && $p->addToCategories([$p->id_category_default]));
    if (isset($a['stock'])) StockAvailable::setQuantity($p->id, 0, $a['stock'], 1);
    foreach ($a['variants'] ?? [] as $sku => $v) { $x = new Combination(); $x->id_product = $p->id; $x->reference = $sku; $x->price = 0; $x->minimal_quantity = 1; $x->add(); $x->setAttributes([$v['attribute']]); StockAvailable::setQuantity($p->id, $x->id, $v['stock'], 1); }
    if (!empty($a['variants'])) Product::updateDefaultAttribute($p->id);
    $out = $p->id; break;
  case 'read':
    foreach ($a['skus'] as $s) { $k = $by($s); if (!$k) { $out[$s] = null; continue; } $p = new Product($k[0], false, $lang); $out[$s] = ['id' => $k[0], 'name' => $p->name, 'price' => (int) round(Product::getPriceStatic($k[0], true, $k[1] ?: null)), 'stock' => (int) $db->getValue('SELECT quantity FROM ' . _DB_PREFIX_ . "stock_available WHERE id_product={$k[0]} AND id_product_attribute={$k[1]}", false), 'images' => count(Image::getImages($lang, $k[0]))]; } break;
  case 'order':
    if (!empty($a['currency'])) {
      $id = (int) Currency::getIdByIsoCode($a['currency']);
      if (!$id) { $cu = new Currency(); $cu->iso_code = $a['currency']; $cu->name = $a['currency']; $cu->numeric_iso_code = '840'; $cu->conversion_rate = 1; $cu->active = 1; $cu->add(); $id = (int) $cu->id; }
      $ctx->currency = new Currency($id);
    }
    $c = new Customer(); $c->firstname = $c->lastname = 'Test'; $c->email = 'lab' . uniqid() . '@example.test'; $c->passwd = Tools::hash('lab-only-' . uniqid()); $c->is_guest = 1; $c->id_default_group = (int) Configuration::get('PS_GUEST_GROUP'); $c->add();
    $n = explode(' ', $a['name'], 2); $ad = new Address(); $ad->id_customer = $c->id; $ad->alias = 'x'; $ad->firstname = $n[0]; $ad->lastname = $n[1] ?? $n[0]; $ad->id_country = (int) Country::getByIso('DZ'); $ad->address1 = $a['street'] ?? 'Cité 200 logements, bât. 4'; $ad->city = $a['city'] ?? 'Kouba'; $ad->phone = $a['phone']; $ad->add();
    $cart = new Cart(); $cart->id_customer = $c->id; $cart->id_address_delivery = $cart->id_address_invoice = $ad->id; $cart->id_currency = $ctx->currency->id; $cart->id_lang = $lang; $cart->id_shop = 1; $cart->id_shop_group = 1; $cart->secure_key = $c->secure_key; $cart->add(); $ctx->cart = $cart; $ctx->customer = $c;
    foreach ($a['lines'] as $l) { $k = $by($l['sku']); if ($cart->updateQty($l['qty'], $k[0], $k[1] ?: null) !== true) throw new Exception('cart refused ' . $l['sku']); }
    $opt = $cart->getDeliveryOptionList(null, true); $first = reset($opt); if ($first) { $cart->setDeliveryOption([$ad->id => key($first)]); $cart->update(); }
    $cod = Module::getInstanceByName('ps_cashondelivery'); $cod->validateOrder($cart->id, (int) Configuration::get('PS_OS_COD_VALIDATION'), $cart->getOrderTotal(true, Cart::BOTH), 'Paiement à la livraison', null, [], null, false, $c->secure_key);
    $out = (string) $cod->currentOrder; break;
  case 'status':
    $o = new Order((int) $a['id']); $h = new OrderHistory(); $h->id_order = $o->id; $h->id_employee = 1; $h->changeIdOrderState((int) Configuration::get(['cancelled' => 'PS_OS_CANCELED', 'delivered' => 'PS_OS_DELIVERED', 'open' => 'PS_OS_COD_VALIDATION'][$a['to']]), $o, true); $h->add(); $out = true; break;
  case 'readOrder':
    $o = new Order((int) $a['id']); $m = ['PS_OS_CANCELED' => 'cancelled', 'PS_OS_DELIVERED' => 'delivered', 'PS_OS_SHIPPING' => 'shipped', 'PS_OS_PREPARATION' => 'preparing', 'PS_OS_REFUND' => 'returned']; $st = 'open'; foreach ($m as $k => $v) if ((int) Configuration::get($k) === (int) $o->current_state) $st = $v;
    $ad = new Address($o->id_address_delivery); $out = ['state' => $st, 'total' => (int) round($o->total_paid_tax_incl), 'phone' => $ad->phone, 'currency' => (new Currency((int) $o->id_currency))->iso_code, 'units' => (int) $db->getValue('SELECT SUM(product_quantity) FROM ' . _DB_PREFIX_ . 'order_detail WHERE id_order=' . (int) $o->id, false)]; break;
}
} catch (Throwable $e) { $out = ['error' => $e->getMessage() . ' @' . basename($e->getFile()) . ':' . $e->getLine()]; }
while (ob_get_level()) ob_end_clean();
echo json_encode(['out' => $out]), "\n";
