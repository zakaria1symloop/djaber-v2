<?php
/**
 * The link with Djaber: the key, the signed calls both ways and the list of what changed here.
 *
 * Djaber reads and writes through one address (`/?wc-api=djaber`), each call signed with the key of the connection.
 * The shop itself only says « something changed » (ring): nothing else leaves it on its own.
 */

defined( 'ABSPATH' ) || exit;

class Djaber_Link {
	const OPTION    = 'djaber_connection';
	const TOLERANCE = 900;

	/** True while Djaber itself is changing the shop: no ring back, no e-mail to the customer. */
	public static $by_djaber = false;
	private static $ring     = false;

	public static function init() {
		if ( get_option( 'djaber_db' ) !== DJABER_WOO_VERSION ) {
			self::install();
		}
		add_action( 'woocommerce_api_djaber', array( __CLASS__, 'serve' ) );

		foreach ( array( 'woocommerce_new_product', 'woocommerce_update_product' ) as $h ) {
			add_action( $h, array( __CLASS__, 'product_changed' ) );
		}
		foreach ( array( 'woocommerce_new_product_variation', 'woocommerce_update_product_variation' ) as $h ) {
			add_action( $h, array( __CLASS__, 'variation_changed' ) );
		}
		add_action( 'wp_trash_post', array( __CLASS__, 'post_changed' ) );
		add_action( 'untrashed_post', array( __CLASS__, 'post_changed' ) );
		foreach ( array( 'woocommerce_new_order', 'woocommerce_update_order', 'woocommerce_order_status_changed', 'woocommerce_reduce_order_stock', 'woocommerce_restore_order_stock' ) as $h ) {
			add_action( $h, array( __CLASS__, 'order_changed' ) );
		}
		// a quantity is read with the others: it only needs a ring
		foreach ( array( 'woocommerce_product_set_stock', 'woocommerce_variation_set_stock' ) as $h ) {
			add_action( $h, array( __CLASS__, 'ring_later' ) );
		}
		add_action( 'shutdown', array( __CLASS__, 'ring_now' ) );
	}

	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset = $wpdb->get_charset_collate();
		dbDelta( "CREATE TABLE {$wpdb->prefix}djaber_changes (\n id bigint(20) unsigned NOT NULL AUTO_INCREMENT,\n kind varchar(10) NOT NULL,\n object_id bigint(20) unsigned NOT NULL,\n at int(10) unsigned NOT NULL,\n PRIMARY KEY  (id),\n KEY object (kind,object_id)\n) $charset;" );
		dbDelta( "CREATE TABLE {$wpdb->prefix}djaber_orders (\n djaber_id char(36) NOT NULL,\n order_id bigint(20) unsigned NOT NULL,\n PRIMARY KEY  (djaber_id),\n KEY order_id (order_id)\n) $charset;" );
		update_option( 'djaber_db', DJABER_WOO_VERSION );
	}

	// --- what changed -----------------------------------------------------------------------------------------------

	public static function mark( $kind, $id ) {
		global $wpdb;
		$id = (int) $id;
		if ( ! $id || ! self::connection() ) {
			return;
		}
		$t = $wpdb->prefix . 'djaber_changes';
		$wpdb->query( $wpdb->prepare( "DELETE FROM $t WHERE kind = %s AND object_id = %d", $kind, $id ) ); // phpcs:ignore
		$wpdb->insert( $t, array( 'kind' => $kind, 'object_id' => $id, 'at' => time() ) );
		self::ring_later();
	}
	public static function product_changed( $id ) {
		self::mark( 'product', $id );
	}
	public static function variation_changed( $id ) {
		self::mark( 'product', wp_get_post_parent_id( $id ) );
	}
	public static function post_changed( $id ) {
		if ( 'product' === get_post_type( $id ) ) {
			self::mark( 'product', $id );
		}
	}
	public static function order_changed( $order ) {
		self::mark( 'order', is_object( $order ) ? $order->get_id() : $order );
	}

	/** Changes after the cursor; the orders of the last minutes are given again (one saved late is never missed). */
	public static function changes( $cursor, $limit ) {
		global $wpdb;
		$t = $wpdb->prefix . 'djaber_changes';
		if ( null === $cursor ) {
			$ids = $wpdb->get_col( "SELECT ID FROM {$wpdb->posts} WHERE post_type = 'product' AND post_status = 'publish' ORDER BY ID" ); // phpcs:ignore
			$wpdb->query( "DELETE FROM $t WHERE kind = 'product'" ); // phpcs:ignore
			foreach ( array_chunk( $ids, 500 ) as $part ) {
				$rows = implode( ',', array_map( function ( $id ) { return "('product'," . (int) $id . ',' . time() . ')'; }, $part ) );
				$wpdb->query( "INSERT INTO $t (kind, object_id, at) VALUES $rows" ); // phpcs:ignore
			}
		}
		$seen = (int) $cursor;
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT id, kind, object_id FROM $t WHERE id > %d ORDER BY id LIMIT %d", $seen, $limit + 1 ) ); // phpcs:ignore
		$more = count( $rows ) > $limit;
		$rows = array_slice( $rows, 0, $limit );
		$out  = array( 'product' => array(), 'order' => array() );
		foreach ( $rows as $r ) {
			$out[ $r->kind ][] = (int) $r->object_id;
			$seen              = max( $seen, (int) $r->id );
		}
		if ( ! $more ) {
			$late         = $wpdb->get_col( $wpdb->prepare( "SELECT object_id FROM $t WHERE kind = 'order' AND at > %d ORDER BY id DESC LIMIT 20", time() - 120 ) ); // phpcs:ignore
			$out['order'] = array_values( array_unique( array_merge( $out['order'], array_map( 'intval', $late ) ) ) );
		}
		return array( 'cursor' => (string) $seen, 'more' => $more, 'products' => $out['product'], 'orders' => $out['order'] );
	}
	public static function behind( $cursor ) {
		global $wpdb;
		$t = $wpdb->prefix . 'djaber_changes';
		return (bool) $wpdb->get_var( $wpdb->prepare( "SELECT 1 FROM $t WHERE kind = 'order' AND id > %d LIMIT 1", (int) $cursor ) ); // phpcs:ignore
	}

	// --- the key ----------------------------------------------------------------------------------------------------

	/** array( u: address of Djaber, c: connection, s: secret ) or null. */
	public static function connection() {
		$c = get_option( self::OPTION );
		return is_array( $c ) && ! empty( $c['s'] ) ? $c : null;
	}
	public static function read_key( $key ) {
		$key = trim( (string) $key );
		if ( 0 !== strpos( $key, 'DJ1.' ) ) {
			return null;
		}
		$c = json_decode( base64_decode( strtr( substr( $key, 4 ), '-_', '+/' ) ), true ); // phpcs:ignore
		return is_array( $c ) && ! empty( $c['u'] ) && ! empty( $c['c'] ) && ! empty( $c['s'] ) && wp_http_validate_url( $c['u'] ) !== null ? array( 'u' => (string) $c['u'], 'c' => (string) $c['c'], 's' => (string) $c['s'] ) : null;
	}
	private static function sign( $secret, $body, $time ) {
		return 't=' . $time . ',v1=' . hash_hmac( 'sha256', $time . '.' . $body, $secret );
	}
	public static function verify( $body, $header ) {
		$c = self::connection();
		if ( ! $c || ! preg_match( '/^t=(\d+),v1=([0-9a-f]{64})$/', (string) $header, $m ) ) {
			return false;
		}
		return abs( time() + (int) get_option( 'djaber_clock', 0 ) - (int) $m[1] ) <= self::TOLERANCE && hash_equals( hash_hmac( 'sha256', $m[1] . '.' . $body, $c['s'] ), $m[2] );
	}

	// --- shop → Djaber ----------------------------------------------------------------------------------------------

	private static function post( $c, $path, $data, $wait ) {
		$body = wp_json_encode( $data );
		return wp_remote_post(
			rtrim( $c['u'], '/' ) . '/api/v1/store-sync/' . $path,
			array(
				'timeout'  => $wait ? 20 : 2,
				'blocking' => $wait,
				'headers'  => array(
					'Content-Type'        => 'application/json',
					'X-Djaber-Connection' => $c['c'],
					'X-Djaber-Signature'  => self::sign( $c['s'], $body, time() + (int) get_option( 'djaber_clock', 0 ) ),
				),
				'body'     => $body,
			)
		);
	}

	/** Presents the shop to Djaber with the key pasted by the merchant. Returns true or the message to show. */
	public static function hello( $c ) {
		$data = array(
			'url'      => add_query_arg( 'wc-api', 'djaber', home_url( '/' ) ),
			'name'     => wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ),
			'version'  => 'WooCommerce ' . WC()->version . ' · Djaber ' . DJABER_WOO_VERSION,
			'currency' => get_woocommerce_currency(),
		);
		$r = self::post( $c, 'hello', $data, true );
		if ( ! is_wp_error( $r ) && 401 === (int) wp_remote_retrieve_response_code( $r ) ) {
			// a server whose clock is wrong: Djaber's time is used from now on
			$there = strtotime( (string) wp_remote_retrieve_header( $r, 'date' ) );
			if ( $there && abs( $there - time() ) > 120 ) {
				update_option( 'djaber_clock', $there - time() );
				$r = self::post( $c, 'hello', $data, true );
			}
		}
		if ( is_wp_error( $r ) ) {
			return Djaber_Admin::t( 'unreachable' ) . ' ' . $r->get_error_message();
		}
		if ( 200 === (int) wp_remote_retrieve_response_code( $r ) ) {
			return true;
		}
		$json = json_decode( wp_remote_retrieve_body( $r ), true );
		return isset( $json['error']['message'] ) ? $json['error']['message'] : Djaber_Admin::t( 'refused' );
	}

	public static function ring_later() {
		if ( ! self::$by_djaber ) {
			self::$ring = true;
		}
	}
	public static function ring_now() {
		$c = self::connection();
		if ( ! self::$ring || ! $c ) {
			return;
		}
		self::$ring = false;
		if ( function_exists( 'fastcgi_finish_request' ) ) {
			// the page is already with the customer
			fastcgi_finish_request();
		}
		self::post( $c, 'ring', array( 'at' => time() ), false );
	}

	// --- Djaber → shop ----------------------------------------------------------------------------------------------

	private static function answer( $status, $data ) {
		while ( ob_get_level() ) {
			ob_end_clean();
		}
		status_header( $status );
		nocache_headers();
		header( 'Content-Type: application/json; charset=utf-8' );
		echo wp_json_encode( $data );
		exit;
	}

	public static function serve() {
		$body = (string) file_get_contents( 'php://input' );
		$c    = self::connection();
		$who  = isset( $_SERVER['HTTP_X_DJABER_CONNECTION'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_DJABER_CONNECTION'] ) ) : '';
		$sig  = isset( $_SERVER['HTTP_X_DJABER_SIGNATURE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_DJABER_SIGNATURE'] ) ) : '';
		if ( ! $c || ! hash_equals( $c['c'], $who ) || ! self::verify( $body, $sig ) ) {
			self::answer( 401, array( 'ok' => false, 'error' => array( 'code' => 'auth', 'message' => 'signature refused' ) ) );
		}
		$in = json_decode( $body, true );
		if ( ! is_array( $in ) || empty( $in['action'] ) ) {
			self::answer( 400, array( 'ok' => false, 'error' => array( 'code' => 'invalid', 'message' => 'unreadable request' ) ) );
		}
		self::$by_djaber = true;
		// Djaber talks to the customer: the shop sends no e-mail for what comes from it
		add_filter( 'pre_wp_mail', '__return_true', 99 );
		if ( function_exists( 'set_time_limit' ) ) {
			@set_time_limit( 120 ); // phpcs:ignore
		}
		wp_raise_memory_limit( 'admin' );
		try {
			$data = Djaber_Shop::handle( (string) $in['action'], $in );
		} catch ( \Throwable $e ) {
			self::answer( 200, array( 'ok' => false, 'error' => array( 'code' => 'refused', 'message' => wp_strip_all_tags( $e->getMessage() ) ) ) );
		}
		update_option( 'djaber_last', time(), false );
		self::answer( 200, array( 'ok' => true, 'data' => $data ) );
	}
}
