<?php
/**
 * What Djaber may read and write in the shop. WooCommerce's own functions do the work: quantities move with its atomic
 * updates, an order takes and gives back its units exactly as one placed on the site.
 */

defined( 'ABSPATH' ) || exit;

class Djaber_Shop {
	const PAGE = 40;

	public static function handle( $action, $in ) {
		switch ( $action ) {
			case 'identify':
				return array( 'name' => wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ), 'version' => 'WooCommerce ' . WC()->version . ' · Djaber ' . DJABER_WOO_VERSION, 'currency' => get_woocommerce_currency() );
			case 'changes':
				$c = Djaber_Link::changes( isset( $in['cursor'] ) ? $in['cursor'] : null, self::PAGE );
				return array(
					'cursor'   => $c['cursor'],
					'more'     => $c['more'],
					'products' => empty( $in['products'] ) ? array() : self::products( $c['products'] ),
					'orders'   => empty( $in['orders'] ) ? array() : self::orders( $c['orders'] ),
				);
			case 'products':
				return array( 'products' => self::products( (array) $in['ids'] ) );
			case 'orders':
				return array( 'orders' => self::orders( (array) $in['ids'] ) );
			case 'snapshot':
				return self::snapshot( $in );
			case 'stock':
				return array( 'results' => array_map( array( __CLASS__, 'move' ), (array) $in['moves'] ) );
			case 'order':
				return self::put_order( (array) $in['order'] );
			case 'state':
				return self::put_state( (int) $in['id'], (string) $in['state'] );
			case 'product':
				return self::put_product( (array) $in['product'] );
		}
		throw new Exception( 'unknown action' );
	}

	// --- products ---------------------------------------------------------------------------------------------------

	private static function text( $html ) {
		$s = preg_replace( '/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/i', "\n", strip_shortcodes( (string) $html ) );
		$s = html_entity_decode( wp_strip_all_tags( $s ), ENT_QUOTES, 'UTF-8' );
		return trim( preg_replace( "/\n\s*\n+/", "\n\n", preg_replace( '/[ \t\x{00a0}]+/u', ' ', $s ) ) );
	}
	private static function price( $v ) {
		return (int) round( (float) $v );
	}
	/** Quantity, or null when WooCommerce does not count this article (or counts it on its parent). */
	private static function stock( $p ) {
		return true === $p->managing_stock() ? (int) floor( (float) $p->get_stock_quantity() ) : null;
	}
	private static function on_sale( $p ) {
		return true === $p->managing_stock() || $p->is_in_stock();
	}

	private static function products( $ids ) {
		$out = array();
		foreach ( array_unique( array_map( 'intval', $ids ) ) as $id ) {
			$p = wc_get_product( $id );
			if ( ! $p || ! in_array( $p->get_type(), array( 'simple', 'variable' ), true ) ) {
				continue;
			}
			$variants = array();
			if ( $p->is_type( 'variable' ) ) {
				foreach ( $p->get_children() as $vid ) {
					$v = wc_get_product( $vid );
					if ( ! $v || '' === $v->get_price() ) {
						continue;
					}
					$attrs = array();
					foreach ( $v->get_variation_attributes( false ) as $tax => $value ) {
						$term = taxonomy_exists( $tax ) ? get_term_by( 'slug', $value, $tax ) : null;
						$name = $term ? $term->name : (string) $value;
						if ( '' !== $name ) {
							$attrs[ wc_attribute_label( $tax, $p ) ] = $name;
						}
					}
					$variants[] = array(
						'id'         => (string) $vid,
						'sku'        => (string) $v->get_sku( 'edit' ),
						'name'       => $attrs ? implode( ' / ', $attrs ) : '#' . $vid,
						'attributes' => (object) $attrs,
						'price'      => self::price( wc_get_price_to_display( $v ) ),
						'stock'      => self::stock( $v ),
						'active'     => 'publish' === $v->get_status() && self::on_sale( $v ),
					);
				}
			}
			$images = array();
			foreach ( array_filter( array_merge( array( $p->get_image_id() ), $p->get_gallery_image_ids() ) ) as $img ) {
				$url = wp_get_attachment_image_url( $img, 'large' );
				if ( $url ) {
					$images[] = $url;
				}
			}
			$price   = '' === $p->get_price() ? 0 : self::price( wc_get_price_to_display( $p ) );
			$regular = $p->is_type( 'simple' ) && $p->is_on_sale() ? self::price( wc_get_price_to_display( $p, array( 'price' => $p->get_regular_price() ) ) ) : 0;
			$desc    = self::text( $p->get_description() );
			$out[]   = array(
				'id'          => (string) $id,
				'sku'         => (string) $p->get_sku(),
				'name'        => html_entity_decode( $p->get_name(), ENT_QUOTES, 'UTF-8' ),
				'description' => '' !== $desc ? $desc : self::text( $p->get_short_description() ),
				'price'       => $price,
				'oldPrice'    => $regular > $price ? $regular : null,
				'stock'       => $variants ? null : self::stock( $p ),
				'weightGrams' => $p->get_weight() ? (int) round( wc_get_weight( (float) $p->get_weight(), 'g' ) ) : null,
				'active'      => 'publish' === $p->get_status() && 'hidden' !== $p->get_catalog_visibility() && ( $variants || self::on_sale( $p ) ),
				'images'      => array_values( array_unique( $images ) ),
				'variants'    => $variants,
			);
		}
		return $out;
	}

	private static function unit( $key ) {
		$ids = explode( ':', (string) $key );
		return wc_get_product( (int) ( isset( $ids[1] ) ? $ids[1] : $ids[0] ) );
	}

	/** Applies a change of quantity once: its key is kept with the article, in the same transaction. */
	public static function move( $m ) {
		global $wpdb;
		$unit = (string) $m['unit'];
		$p    = self::unit( $unit );
		if ( ! $p || true !== $p->managing_stock() ) {
			return array( 'unit' => $unit, 'ok' => false, 'error' => 'article without stock management' );
		}
		if ( get_post_meta( $p->get_id(), '_djaber_key', true ) === (string) $m['key'] ) {
			return array( 'unit' => $unit, 'ok' => true );
		}
		$delta = (int) $m['delta'];
		$wpdb->query( 'START TRANSACTION' );
		$done = wc_update_product_stock( $p, abs( $delta ), $delta > 0 ? 'increase' : 'decrease' );
		update_post_meta( $p->get_id(), '_djaber_key', (string) $m['key'] );
		$wpdb->query( 'COMMIT' );
		return is_wp_error( $done ) || false === $done ? array( 'unit' => $unit, 'ok' => false, 'error' => 'refused' ) : array( 'unit' => $unit, 'ok' => true );
	}

	private static function snapshot( $in ) {
		$stock = array();
		foreach ( (array) $in['units'] as $u ) {
			$p = self::unit( $u );
			if ( $p ) {
				$stock[ $u ] = self::stock( $p );
			}
		}
		$taken = array();
		foreach ( (array) $in['orders'] as $id ) {
			$o = wc_get_order( (int) $id );
			if ( $o ) {
				$taken[ (string) $id ] = (object) self::taken( $o );
			}
		}
		return array( 'stock' => (object) $stock, 'taken' => (object) $taken, 'behind' => Djaber_Link::behind( isset( $in['cursor'] ) ? $in['cursor'] : 0 ) );
	}

	// --- orders -----------------------------------------------------------------------------------------------------

	/** Units WooCommerce took out for each line and has not given back. */
	private static function taken( $order ) {
		$out = array();
		foreach ( $order->get_items() as $i ) {
			$q = (int) $i->get_meta( '_reduced_stock', true );
			if ( $q ) {
				$u         = $i->get_product_id() . ( $i->get_variation_id() ? ':' . $i->get_variation_id() : '' );
				$out[ $u ] = ( isset( $out[ $u ] ) ? $out[ $u ] : 0 ) + $q;
			}
		}
		return $out;
	}
	private static function state( $order ) {
		$map = array( 'completed' => 'delivered', 'cancelled' => 'cancelled', 'failed' => 'cancelled', 'trash' => 'cancelled', 'refunded' => 'returned' );
		$s   = $order->get_status();
		return isset( $map[ $s ] ) ? $map[ $s ] : 'open';
	}
	private static function djaber_id( $order_id ) {
		global $wpdb;
		return $wpdb->get_var( $wpdb->prepare( "SELECT djaber_id FROM {$wpdb->prefix}djaber_orders WHERE order_id = %d", $order_id ) ); // phpcs:ignore
	}

	private static function orders( $ids ) {
		$out = array();
		foreach ( array_unique( array_map( 'intval', $ids ) ) as $id ) {
			$o = wc_get_order( $id );
			if ( ! $o || 'shop_order' !== $o->get_type() ) {
				continue;
			}
			$djaber = self::djaber_id( $id );
			// an online payment not finished yet is not an order to prepare
			if ( ! $djaber && in_array( $o->get_status(), array( 'pending', 'checkout-draft', 'auto-draft', 'draft' ), true ) ) {
				continue;
			}
			$taken = self::taken( $o );
			$lines = array();
			foreach ( $o->get_items() as $i ) {
				$p       = $i->get_product();
				$u       = $i->get_product_id() . ( $i->get_variation_id() ? ':' . $i->get_variation_id() : '' );
				$q       = $i->get_quantity() + $o->get_qty_refunded_for_item( $i->get_id() );
				$lines[] = array(
					'productId' => $i->get_product_id() ? (string) $i->get_product_id() : '',
					'variantId' => $i->get_variation_id() ? (string) $i->get_variation_id() : null,
					'sku'       => $p ? (string) $p->get_sku() : '',
					'name'      => $i->get_name(),
					'quantity'  => (int) $q,
					'total'     => self::price( $i->get_total() + $i->get_total_tax() ),
					'taken'     => isset( $taken[ $u ] ) ? $taken[ $u ] : 0,
				);
			}
			$fees = 0;
			foreach ( $o->get_fees() as $f ) {
				$fees += $f->get_total() + $f->get_total_tax();
			}
			$ship    = (bool) $o->get_shipping_address_1();
			$pick    = function ( $field ) use ( $o, $ship ) {
				$v = $ship ? $o->{"get_shipping_$field"}() : '';
				return $v ? $v : $o->{"get_billing_$field"}();
			};
			$country = $pick( 'country' );
			$states  = WC()->countries->get_states( $country );
			$state   = $pick( 'state' );
			$phone   = $o->get_billing_phone() ? $o->get_billing_phone() : ( method_exists( $o, 'get_shipping_phone' ) ? $o->get_shipping_phone() : '' );
			$out[]   = array(
				'id'        => (string) $id,
				'number'    => (string) $o->get_order_number(),
				'state'     => self::state( $o ),
				'createdAt' => $o->get_date_created() ? gmdate( 'Y-m-d\TH:i:s\Z', $o->get_date_created()->getTimestamp() ) : gmdate( 'Y-m-d\TH:i:s\Z' ),
				'currency'  => (string) $o->get_currency(),
				'client'    => array( 'name' => trim( $o->get_formatted_billing_full_name() ) ? trim( $o->get_formatted_billing_full_name() ) : trim( $o->get_formatted_shipping_full_name() ), 'phone' => (string) $phone, 'email' => (string) $o->get_billing_email() ),
				'address'   => array( 'wilaya' => isset( $states[ $state ] ) ? html_entity_decode( $states[ $state ], ENT_QUOTES, 'UTF-8' ) : (string) $state, 'commune' => (string) $pick( 'city' ), 'street' => trim( $pick( 'address_1' ) . ' ' . $pick( 'address_2' ) ) ),
				'shipping'  => max( 0, self::price( $o->get_shipping_total() + $o->get_shipping_tax() + $fees ) ),
				'paid'      => (bool) $o->get_date_paid() && 'cod' !== $o->get_payment_method(),
				'note'      => (string) $o->get_customer_note(),
				'lines'     => $lines,
				'djaberId'  => $djaber ? $djaber : null,
			);
		}
		return $out;
	}

	private static function wilaya_state( $code, $name ) {
		$states = (array) WC()->countries->get_states( 'DZ' );
		$key    = sprintf( 'DZ-%02d', (int) $code );
		return isset( $states[ $key ] ) ? $key : (string) $name;
	}

	private static function fill( $order, $o ) {
		foreach ( array( 'billing', 'shipping' ) as $k ) {
			$order->{"set_{$k}_first_name"}( $o['client']['name'] );
			$order->{"set_{$k}_country"}( 'DZ' );
			$order->{"set_{$k}_state"}( self::wilaya_state( $o['address']['wilayaCode'], $o['address']['wilaya'] ) );
			$order->{"set_{$k}_city"}( $o['address']['commune'] );
			$order->{"set_{$k}_address_1"}( ( empty( $o['address']['stopdesk'] ) ? '' : 'Bureau : ' ) . $o['address']['street'] );
		}
		$order->set_billing_phone( $o['client']['phone'] );
		if ( ! empty( $o['client']['email'] ) && is_email( $o['client']['email'] ) ) {
			$order->set_billing_email( $o['client']['email'] );
		}
		$order->set_customer_note( $o['note'] );
		foreach ( $o['lines'] as $l ) {
			$p    = wc_get_product( (int) ( $l['variantId'] ? $l['variantId'] : $l['productId'] ) );
			$item = new WC_Order_Item_Product();
			if ( $p ) {
				$item->set_product( $p );
			}
			$item->set_name( $p ? $p->get_name() : $l['name'] );
			$item->set_quantity( (int) $l['quantity'] );
			$item->set_subtotal( $l['total'] );
			$item->set_total( $l['total'] );
			$order->add_item( $item );
		}
		if ( $o['shipping'] > 0 ) {
			$s = new WC_Order_Item_Shipping();
			$s->set_method_title( 'Livraison' );
			$s->set_total( $o['shipping'] );
			$order->add_item( $s );
		}
		if ( $o['discount'] > 0 ) {
			$f = new WC_Order_Item_Fee();
			$f->set_name( 'Remise' );
			$f->set_total( -1 * $o['discount'] );
			$f->set_tax_status( 'none' );
			$order->add_item( $f );
		}
		$order->calculate_totals( false );
	}

	private static function put_order( $o ) {
		global $wpdb;
		$t  = $wpdb->prefix . 'djaber_orders';
		$id = (int) $wpdb->get_var( $wpdb->prepare( "SELECT order_id FROM $t WHERE djaber_id = %s", $o['djaberId'] ) ); // phpcs:ignore
		$order = $id ? wc_get_order( $id ) : null;
		if ( $order ) {
			if ( ! in_array( $order->get_status(), array( 'pending', 'on-hold', 'processing' ), true ) ) {
				return array( 'id' => (string) $id, 'number' => (string) $order->get_order_number(), 'state' => self::state( $order ) );
			}
			// the content changed in Djaber: the units go back, the lines are written again, the units are taken again
			wc_increase_stock_levels( $order );
			$order->get_data_store()->set_stock_reduced( $id, false );
			$order->remove_order_items();
			self::fill( $order, $o );
			$order->save();
			wc_maybe_reduce_stock_levels( $id );
			$order->add_order_note( sprintf( 'Djaber %s : commande mise à jour.', $o['number'] ) );
		} else {
			$order = wc_create_order( array( 'status' => 'pending', 'created_via' => 'djaber' ) );
			if ( is_wp_error( $order ) ) {
				throw new Exception( $order->get_error_message() );
			}
			$id = $order->get_id();
			// written before anything else: a call cut here finds the same order again
			$wpdb->replace( $t, array( 'djaber_id' => $o['djaberId'], 'order_id' => $id ) );
			$order->set_currency( 'DZD' );
			self::fill( $order, $o );
			$order->set_payment_method( 'cod' );
			$order->set_payment_method_title( empty( $o['paid'] ) ? 'Paiement à la livraison' : 'Payée (Djaber)' );
			$order->save();
			$order->update_status( 'processing', sprintf( 'Commande Djaber %s.', $o['number'] ) );
		}
		$order = wc_get_order( $id );
		return array( 'id' => (string) $id, 'number' => (string) $order->get_order_number(), 'state' => self::state( $order ) );
	}

	private static function put_state( $id, $state ) {
		$order = wc_get_order( $id );
		if ( ! $order ) {
			throw new Exception( 'order not found' );
		}
		$now = self::state( $order );
		if ( $now !== $state ) {
			$to = array( 'delivered' => 'completed', 'cancelled' => 'cancelled', 'returned' => 'refunded' );
			if ( isset( $to[ $state ] ) ) {
				$order->update_status( $to[ $state ], 'Djaber :' );
			} else {
				// WooCommerce has no « preparing » nor « shipped »: the order stays open, the step is written in its notes
				if ( 'open' !== $now ) {
					$order->update_status( 'processing', 'Djaber :' );
				}
				$steps = array( 'preparing' => 'en préparation', 'shipped' => 'expédiée' );
				if ( isset( $steps[ $state ] ) ) {
					$order->add_order_note( 'Djaber : ' . $steps[ $state ] . '.' );
				}
			}
			$order = wc_get_order( $id );
		}
		return array( 'state' => self::state( $order ) );
	}

	// --- products of Djaber -----------------------------------------------------------------------------------------

	private static function set_price( $p, $price, $old ) {
		$p->set_regular_price( (string) ( $old ? $old : $price ) );
		$p->set_sale_price( $old ? (string) $price : '' );
	}

	private static function put_product( $in ) {
		if ( ! empty( $in['externalId'] ) ) {
			$p = wc_get_product( (int) $in['externalId'] );
			if ( ! $p ) {
				throw new Exception( 'product not found' );
			}
			$p->set_name( $in['name'] );
			if ( self::text( $p->get_description() ) !== $in['description'] ) {
				$p->set_description( wpautop( esc_html( $in['description'] ) ) );
			}
			if ( $p->is_type( 'simple' ) ) {
				self::set_price( $p, $in['price'], $in['oldPrice'] );
			}
			$p->save();
			foreach ( (array) $in['variants'] as $v ) {
				$x = wc_get_product( (int) $v['externalId'] );
				if ( $x && self::price( $x->get_price() ) !== (int) $v['price'] ) {
					self::set_price( $x, $v['price'], null );
					$x->save();
				}
			}
			if ( $p->is_type( 'variable' ) ) {
				WC_Product_Variable::sync( $p->get_id() );
			}
			return array( 'id' => (string) $p->get_id(), 'variants' => (object) array() );
		}

		// sent once already (the answer was lost)
		$known = get_posts( array( 'post_type' => 'product', 'post_status' => 'any', 'meta_key' => '_djaber_id', 'meta_value' => $in['djaberId'], 'fields' => 'ids', 'numberposts' => 1 ) ); // phpcs:ignore
		$many  = ! empty( $in['variants'] );
		if ( ! $known ) {
			$p = $many ? new WC_Product_Variable() : new WC_Product_Simple();
			$p->set_name( $in['name'] );
			$p->set_description( wpautop( esc_html( $in['description'] ) ) );
			if ( $in['sku'] && ! wc_get_product_id_by_sku( $in['sku'] ) ) {
				$p->set_sku( $in['sku'] );
			}
			if ( $in['weightGrams'] ) {
				$p->set_weight( (string) wc_get_weight( $in['weightGrams'], get_option( 'woocommerce_weight_unit' ), 'g' ) );
			}
			if ( $many ) {
				$a = new WC_Product_Attribute();
				$a->set_name( 'Variante' );
				$a->set_options( array_column( $in['variants'], 'name' ) );
				$a->set_visible( true );
				$a->set_variation( true );
				$p->set_attributes( array( $a ) );
			} else {
				self::set_price( $p, $in['price'], $in['oldPrice'] );
				if ( null !== $in['stock'] ) {
					$p->set_manage_stock( true );
					$p->set_stock_quantity( (int) $in['stock'] );
				}
			}
			$p->update_meta_data( '_djaber_id', $in['djaberId'] );
			$p->set_status( 'publish' );
			$id = $p->save();
			self::pictures( $p, (array) $in['images'] );
		} else {
			$id = (int) $known[0];
		}
		$map  = array();
		$have = array();
		foreach ( $many ? wc_get_product( $id )->get_children() : array() as $vid ) {
			$have[ (string) get_post_meta( $vid, '_djaber_id', true ) ] = $vid;
		}
		foreach ( (array) $in['variants'] as $v ) {
			if ( ! isset( $have[ $v['djaberId'] ] ) ) {
				$x = new WC_Product_Variation();
				$x->set_parent_id( $id );
				$x->set_attributes( array( 'variante' => $v['name'] ) );
				$x->set_regular_price( (string) $v['price'] );
				if ( $v['sku'] && ! wc_get_product_id_by_sku( $v['sku'] ) ) {
					$x->set_sku( $v['sku'] );
				}
				if ( null !== $v['stock'] ) {
					$x->set_manage_stock( true );
					$x->set_stock_quantity( (int) $v['stock'] );
				}
				$x->update_meta_data( '_djaber_id', $v['djaberId'] );
				$have[ $v['djaberId'] ] = $x->save();
			}
			$map[ $v['djaberId'] ] = (string) $have[ $v['djaberId'] ];
		}
		if ( $many ) {
			WC_Product_Variable::sync( $id );
		}
		return array( 'id' => (string) $id, 'variants' => (object) $map );
	}

	/** A picture that cannot be copied never blocks its product. */
	private static function pictures( $p, $urls ) {
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';
		$c    = Djaber_Link::connection();
		$host = wp_parse_url( $c['u'], PHP_URL_HOST );
		$own  = function ( $ok, $h ) use ( $host ) {
			return $ok || $h === $host;
		};
		$port = function ( $ports ) use ( $c ) {
			$ports[] = (int) wp_parse_url( $c['u'], PHP_URL_PORT );
			return $ports;
		};
		add_filter( 'http_request_host_is_external', $own, 10, 2 );
		add_filter( 'http_allowed_safe_ports', $port );
		$ids = array();
		foreach ( array_slice( $urls, 0, 5 ) as $url ) {
			$tmp = download_url( $url, 30 );
			if ( is_wp_error( $tmp ) ) {
				continue;
			}
			$type = wp_get_image_mime( $tmp );
			$ext  = array( 'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif' );
			$id   = isset( $ext[ $type ] ) ? media_handle_sideload( array( 'name' => sanitize_title( $p->get_name() ) . '-' . ( count( $ids ) + 1 ) . '.' . $ext[ $type ], 'tmp_name' => $tmp ), $p->get_id() ) : new WP_Error( 'type' );
			if ( is_wp_error( $id ) ) {
				@unlink( $tmp ); // phpcs:ignore
			} else {
				$ids[] = $id;
			}
		}
		remove_filter( 'http_request_host_is_external', $own, 10 );
		remove_filter( 'http_allowed_safe_ports', $port );
		if ( $ids ) {
			$p->set_image_id( array_shift( $ids ) );
			$p->set_gallery_image_ids( $ids );
			$p->save();
		}
	}
}
