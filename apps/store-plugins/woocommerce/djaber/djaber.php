<?php
/**
 * Plugin Name: Djaber pour WooCommerce
 * Description: Relie votre boutique à Djaber : produits, quantités, commandes et statuts, dans les deux sens.
 * Version: 1.0.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * WC requires at least: 7.0
 * Author: Djaber
 * License: GPLv2 or later
 * Text Domain: djaber
 */

defined( 'ABSPATH' ) || exit;

define( 'DJABER_WOO_VERSION', '1.0.0' );
define( 'DJABER_WOO_FILE', __FILE__ );

require_once __DIR__ . '/includes/class-djaber-link.php';
require_once __DIR__ . '/includes/class-djaber-shop.php';
require_once __DIR__ . '/includes/class-djaber-admin.php';

register_activation_hook( __FILE__, array( 'Djaber_Link', 'install' ) );

add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'cart_checkout_blocks', __FILE__, true );
		}
	}
);

add_action(
	'plugins_loaded',
	function () {
		if ( ! class_exists( 'WooCommerce' ) ) {
			add_action(
				'admin_notices',
				function () {
					echo '<div class="notice notice-error"><p>' . esc_html( Djaber_Admin::t( 'need_woo' ) ) . '</p></div>';
				}
			);
			return;
		}
		Djaber_Link::init();
		Djaber_Admin::init();
	}
);
