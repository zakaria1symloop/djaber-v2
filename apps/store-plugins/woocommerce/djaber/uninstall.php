<?php
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;
global $wpdb;
foreach ( array( 'djaber_connection', 'djaber_last', 'djaber_clock', 'djaber_db' ) as $o ) {
	delete_option( $o );
}
$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}djaber_changes, {$wpdb->prefix}djaber_orders" ); // phpcs:ignore
