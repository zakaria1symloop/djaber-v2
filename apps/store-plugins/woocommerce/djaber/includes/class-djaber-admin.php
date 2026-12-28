<?php
/** WooCommerce › Djaber: paste the key, see the state, disconnect. */

defined( 'ABSPATH' ) || exit;

class Djaber_Admin {
	private static $texts = array(
		'fr' => array(
			'need_woo'    => 'Djaber : installez et activez WooCommerce.',
			'intro'       => 'Djaber reçoit vos produits, vos quantités et vos commandes, et renvoie ici les siennes. Une vente d’un côté baisse la quantité de l’autre.',
			'steps'       => 'Dans Djaber : Paramètres › Intégrations › Boutiques & ERP › Connecter une boutique. Copiez la clé affichée et collez-la ici.',
			'key'         => 'Clé de connexion',
			'connect'     => 'Connecter',
			'connected'   => 'Connectée à Djaber.',
			'last'        => 'Dernier échange : il y a %s.',
			'never'       => 'En attente du premier échange.',
			'disconnect'  => 'Déconnecter',
			'gone'        => 'Boutique déconnectée. Supprimez aussi la connexion dans Djaber.',
			'bad_key'     => 'Cette clé n’est pas valide : copiez-la en entier depuis Djaber (elle commence par « DJ1. »).',
			'unreachable' => 'Djaber ne répond pas.',
			'refused'     => 'Djaber a refusé la connexion.',
			'currency'    => 'La boutique doit être en dinar algérien : WooCommerce › Réglages › Devise = DZD.',
			'stock'       => 'La gestion de stock est désactivée (WooCommerce › Réglages › Produits › Inventaire) : les quantités ne seront pas suivies.',
			'settings'    => 'Réglages',
		),
		'ar' => array(
			'need_woo'    => 'جابر: ثبّت WooCommerce وفعّله.',
			'intro'       => 'يستقبل جابر منتجاتك وكمياتك وطلباتك، ويرسل طلباته إلى هنا. كل بيع في جهة يُنقص الكمية في الجهة الأخرى.',
			'steps'       => 'في جابر: الإعدادات › التكاملات › المتاجر و ERP › ربط متجر. انسخ المفتاح المعروض وألصقه هنا.',
			'key'         => 'مفتاح الاتصال',
			'connect'     => 'ربط',
			'connected'   => 'متصل بجابر.',
			'last'        => 'آخر تبادل: منذ %s.',
			'never'       => 'في انتظار أول تبادل.',
			'disconnect'  => 'قطع الاتصال',
			'gone'        => 'تم قطع الاتصال. احذف الاتصال في جابر أيضًا.',
			'bad_key'     => 'هذا المفتاح غير صالح: انسخه كاملًا من جابر (يبدأ بـ « DJ1. »).',
			'unreachable' => 'جابر لا يستجيب.',
			'refused'     => 'رفض جابر الاتصال.',
			'currency'    => 'يجب أن يكون المتجر بالدينار الجزائري: WooCommerce › الإعدادات › العملة = DZD.',
			'stock'       => 'إدارة المخزون معطّلة (WooCommerce › الإعدادات › المنتجات › المخزون): لن تُتابَع الكميات.',
			'settings'    => 'الإعدادات',
		),
		'en' => array(
			'need_woo'    => 'Djaber: install and activate WooCommerce.',
			'intro'       => 'Djaber receives your products, quantities and orders, and sends its own orders here. A sale on one side lowers the quantity on the other.',
			'steps'       => 'In Djaber: Settings › Integrations › Shops & ERP › Connect a shop. Copy the key shown and paste it here.',
			'key'         => 'Connection key',
			'connect'     => 'Connect',
			'connected'   => 'Connected to Djaber.',
			'last'        => 'Last exchange: %s ago.',
			'never'       => 'Waiting for the first exchange.',
			'disconnect'  => 'Disconnect',
			'gone'        => 'Shop disconnected. Delete the connection in Djaber too.',
			'bad_key'     => 'This key is not valid: copy it entirely from Djaber (it starts with “DJ1.”).',
			'unreachable' => 'Djaber does not answer.',
			'refused'     => 'Djaber refused the connection.',
			'currency'    => 'The shop must be in Algerian dinar: WooCommerce › Settings › Currency = DZD.',
			'stock'       => 'Stock management is off (WooCommerce › Settings › Products › Inventory): quantities will not be followed.',
			'settings'    => 'Settings',
		),
	);

	public static function t( $key ) {
		$l = substr( function_exists( 'determine_locale' ) ? determine_locale() : get_locale(), 0, 2 );
		$l = isset( self::$texts[ $l ] ) ? $l : 'fr';
		return self::$texts[ $l ][ $key ];
	}

	public static function init() {
		add_action(
			'admin_menu',
			function () {
				add_submenu_page( 'woocommerce', 'Djaber', 'Djaber', 'manage_woocommerce', 'djaber', array( __CLASS__, 'page' ) );
			},
			60
		);
		add_action( 'admin_post_djaber_connect', array( __CLASS__, 'connect' ) );
		add_action( 'admin_post_djaber_disconnect', array( __CLASS__, 'disconnect' ) );
		add_filter(
			'plugin_action_links_' . plugin_basename( DJABER_WOO_FILE ),
			function ( $links ) {
				array_unshift( $links, '<a href="' . esc_url( admin_url( 'admin.php?page=djaber' ) ) . '">' . esc_html( self::t( 'settings' ) ) . '</a>' );
				return $links;
			}
		);
	}

	private static function back( $type, $message ) {
		set_transient( 'djaber_notice_' . get_current_user_id(), array( $type, $message ), 60 );
		wp_safe_redirect( admin_url( 'admin.php?page=djaber' ) );
		exit;
	}
	private static function check( $action ) {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			wp_die( '', 403 );
		}
		check_admin_referer( $action );
	}

	public static function connect() {
		self::check( 'djaber_connect' );
		$c = Djaber_Link::read_key( isset( $_POST['key'] ) ? sanitize_text_field( wp_unslash( $_POST['key'] ) ) : '' ); // phpcs:ignore
		if ( ! $c ) {
			self::back( 'error', self::t( 'bad_key' ) );
		}
		if ( 'DZD' !== get_woocommerce_currency() ) {
			self::back( 'error', self::t( 'currency' ) );
		}
		// saved first: Djaber may read the shop as soon as it is told
		$before = get_option( Djaber_Link::OPTION );
		update_option( Djaber_Link::OPTION, $c, true );
		$r = Djaber_Link::hello( $c );
		if ( true !== $r ) {
			$before ? update_option( Djaber_Link::OPTION, $before, true ) : delete_option( Djaber_Link::OPTION );
			self::back( 'error', $r );
		}
		self::back( 'success', self::t( 'connected' ) );
	}

	public static function disconnect() {
		self::check( 'djaber_disconnect' );
		delete_option( Djaber_Link::OPTION );
		delete_option( 'djaber_last' );
		delete_option( 'djaber_clock' );
		self::back( 'success', self::t( 'gone' ) );
	}

	public static function page() {
		$c      = Djaber_Link::connection();
		$notice = get_transient( 'djaber_notice_' . get_current_user_id() );
		delete_transient( 'djaber_notice_' . get_current_user_id() );
		$last = (int) get_option( 'djaber_last' );
		?>
		<div class="wrap">
			<h1>Djaber</h1>
			<?php if ( $notice ) : ?>
				<div class="notice notice-<?php echo esc_attr( $notice[0] ); ?>"><p><?php echo esc_html( $notice[1] ); ?></p></div>
			<?php endif; ?>
			<?php if ( 'yes' !== get_option( 'woocommerce_manage_stock' ) ) : ?>
				<div class="notice notice-warning"><p><?php echo esc_html( self::t( 'stock' ) ); ?></p></div>
			<?php endif; ?>
			<div class="card" style="max-width:720px">
				<p><?php echo esc_html( self::t( 'intro' ) ); ?></p>
				<?php if ( $c ) : ?>
					<p><strong style="color:#00752f">● <?php echo esc_html( self::t( 'connected' ) ); ?></strong><br>
					<?php echo esc_html( $last ? sprintf( self::t( 'last' ), human_time_diff( $last ) ) : self::t( 'never' ) ); ?></p>
					<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
						<input type="hidden" name="action" value="djaber_disconnect">
						<?php wp_nonce_field( 'djaber_disconnect' ); ?>
						<p><button class="button"><?php echo esc_html( self::t( 'disconnect' ) ); ?></button></p>
					</form>
				<?php else : ?>
					<p><?php echo esc_html( self::t( 'steps' ) ); ?></p>
					<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
						<input type="hidden" name="action" value="djaber_connect">
						<?php wp_nonce_field( 'djaber_connect' ); ?>
						<p><label for="djaber-key"><strong><?php echo esc_html( self::t( 'key' ) ); ?></strong></label><br>
						<textarea id="djaber-key" name="key" rows="4" class="large-text code" dir="ltr" placeholder="DJ1.…" required autocomplete="off"></textarea></p>
						<p><button class="button button-primary"><?php echo esc_html( self::t( 'connect' ) ); ?></button></p>
					</form>
				<?php endif; ?>
			</div>
		</div>
		<?php
	}
}
