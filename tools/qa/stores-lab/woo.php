<?php
// Acts in a REAL WooCommerce test shop (never a merchant's): php woo.php <wordpress folder> <op> '<json>'
[$_, $root, $op, $json] = $argv + [null, null, null, '{}'];
$a = json_decode($json, true) ?: [];
$_SERVER['HTTP_HOST'] = 'localhost:8091'; $_SERVER['SERVER_NAME'] = 'localhost'; $_SERVER['REQUEST_URI'] = '/';
ob_start();
require $root . '/wp-load.php';
wp_set_current_user(1);
add_filter('pre_wp_mail', '__return_true');
$by = function ($sku) { $p = wc_get_product(wc_get_product_id_by_sku($sku)); if (!$p) throw new Exception("no article $sku"); return $p; };
$out = null;
switch ($op) {
  case 'connect':
    $c = Djaber_Link::read_key($a['key']); update_option(Djaber_Link::OPTION, $c, true); $out = Djaber_Link::hello($c); break;
  case 'disconnect': delete_option(Djaber_Link::OPTION); $out = true; break;
  case 'only': // keeps the articles of earlier runs out of the way
    foreach (wc_get_products(['limit' => -1, 'status' => 'publish']) as $p) if (strpos((string) $p->get_sku(), rtrim($a['like'], '%')) !== 0) { $p->set_status('draft'); $p->save(); } $out = true; break;
  case 'article':
    $p = wc_get_product_id_by_sku($a['sku']) ? $by($a['sku']) : new WC_Product_Simple();
    if (!$p->get_id()) { $p->set_sku($a['sku']); $p->set_status('publish'); }
    if (isset($a['name'])) $p->set_name($a['name']);
    if (isset($a['price'])) { $p->set_regular_price((string) $a['price']); $p->set_sale_price(''); }
    if (isset($a['stock'])) { $p->set_manage_stock(true); $p->set_stock_quantity($a['stock']); }
    $out = $p->save(); break;
  case 'read':
    foreach ($a['skus'] as $s) { $id = wc_get_product_id_by_sku($s); if (!$id) { $out[$s] = null; continue; } $p = wc_get_product($id); $out[$s] = ['id' => $id, 'name' => $p->get_name(), 'price' => (int) $p->get_price(), 'stock' => $p->get_stock_quantity(), 'images' => count(array_filter([$p->get_image_id()]))]; } break;
  case 'order':
    $o = wc_create_order(['status' => 'pending', 'created_via' => 'checkout']);
    if (!empty($a['currency'])) $o->set_currency($a['currency']);
    foreach ($a['lines'] as $l) $o->add_product($by($l['sku']), $l['qty']);
    $adr = ['first_name' => $a['name'], 'address_1' => $a['street'] ?? 'Cité 200 logements, bât. 4', 'city' => $a['city'] ?? 'Kouba', 'state' => $a['state'] ?? 'DZ-16', 'country' => 'DZ', 'phone' => $a['phone']];
    $o->set_address($adr, 'billing'); $o->set_address($adr, 'shipping');
    if (!empty($a['shipping'])) { $s = new WC_Order_Item_Shipping(); $s->set_method_title('Livraison'); $s->set_total($a['shipping']); $o->add_item($s); }
    $o->set_customer_note($a['note'] ?? ''); $o->set_payment_method('cod'); $o->calculate_totals(); $o->save(); $o->update_status('processing'); $out = (string) $o->get_id(); break;
  case 'status':
    $map = ['cancelled' => 'cancelled', 'delivered' => 'completed', 'open' => 'processing']; $o = wc_get_order($a['id']); $o->update_status($map[$a['to']]); $out = $o->get_status(); break;
  case 'readOrder':
    $o = wc_get_order($a['id']); $out = ['state' => ['processing' => 'open', 'completed' => 'delivered', 'refunded' => 'returned'][$o->get_status()] ?? $o->get_status(), 'total' => (int) $o->get_total(), 'phone' => $o->get_billing_phone(), 'currency' => $o->get_currency(), 'units' => array_sum(array_map(function ($i) { return $i->get_quantity(); }, $o->get_items()))]; break;
}
while (ob_get_level()) ob_end_clean();
echo json_encode(['out' => $out]), "\n";
