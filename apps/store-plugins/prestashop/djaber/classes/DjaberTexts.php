<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

class DjaberTexts
{
    private static $texts = [
        'fr' => [
            'about' => 'Relie votre boutique à Djaber : produits, quantités, commandes et statuts, dans les deux sens.',
            'intro' => 'Djaber reçoit vos produits, vos quantités et vos commandes, et renvoie ici les siennes. Une vente d’un côté baisse la quantité de l’autre.',
            'steps' => 'Dans Djaber : Paramètres › Intégrations › Boutiques & ERP › Connecter une boutique. Copiez la clé affichée et collez-la ici.',
            'key' => 'Clé de connexion',
            'connect' => 'Connecter',
            'connected' => 'Connectée à Djaber.',
            'last' => 'Dernier échange : %s.',
            'never' => 'En attente du premier échange.',
            'disconnect' => 'Déconnecter',
            'gone' => 'Boutique déconnectée. Supprimez aussi la connexion dans Djaber.',
            'bad_key' => 'Cette clé n’est pas valide : copiez-la en entier depuis Djaber (elle commence par « DJ1. »).',
            'unreachable' => 'Djaber ne répond pas.',
            'refused' => 'Djaber a refusé la connexion.',
            'currency' => 'La devise par défaut de la boutique doit être le dinar algérien (DZD) : International › Localisation.',
            'stock' => 'La gestion des stocks est désactivée (Paramètres de la boutique › Produits) : les quantités ne seront pas suivies.',
        ],
        'ar' => [
            'about' => 'يربط متجرك بجابر: المنتجات والكميات والطلبات والحالات، في الاتجاهين.',
            'intro' => 'يستقبل جابر منتجاتك وكمياتك وطلباتك، ويرسل طلباته إلى هنا. كل بيع في جهة يُنقص الكمية في الجهة الأخرى.',
            'steps' => 'في جابر: الإعدادات › التكاملات › المتاجر و ERP › ربط متجر. انسخ المفتاح المعروض وألصقه هنا.',
            'key' => 'مفتاح الاتصال',
            'connect' => 'ربط',
            'connected' => 'متصل بجابر.',
            'last' => 'آخر تبادل: %s.',
            'never' => 'في انتظار أول تبادل.',
            'disconnect' => 'قطع الاتصال',
            'gone' => 'تم قطع الاتصال. احذف الاتصال في جابر أيضًا.',
            'bad_key' => 'هذا المفتاح غير صالح: انسخه كاملًا من جابر (يبدأ بـ « DJ1. »).',
            'unreachable' => 'جابر لا يستجيب.',
            'refused' => 'رفض جابر الاتصال.',
            'currency' => 'يجب أن تكون العملة الافتراضية للمتجر هي الدينار الجزائري (DZD).',
            'stock' => 'إدارة المخزون معطّلة (إعدادات المتجر › المنتجات): لن تُتابَع الكميات.',
        ],
        'en' => [
            'about' => 'Links your shop to Djaber: products, quantities, orders and statuses, both ways.',
            'intro' => 'Djaber receives your products, quantities and orders, and sends its own orders here. A sale on one side lowers the quantity on the other.',
            'steps' => 'In Djaber: Settings › Integrations › Shops & ERP › Connect a shop. Copy the key shown and paste it here.',
            'key' => 'Connection key',
            'connect' => 'Connect',
            'connected' => 'Connected to Djaber.',
            'last' => 'Last exchange: %s.',
            'never' => 'Waiting for the first exchange.',
            'disconnect' => 'Disconnect',
            'gone' => 'Shop disconnected. Delete the connection in Djaber too.',
            'bad_key' => 'This key is not valid: copy it entirely from Djaber (it starts with “DJ1.”).',
            'unreachable' => 'Djaber does not answer.',
            'refused' => 'Djaber refused the connection.',
            'currency' => 'The default currency of the shop must be the Algerian dinar (DZD): International › Localization.',
            'stock' => 'Stock management is off (Shop Parameters › Product Settings): quantities will not be followed.',
        ],
    ];

    public static function get($key)
    {
        $c = Context::getContext();
        $l = isset($c->language) && $c->language ? $c->language->iso_code : 'fr';

        return self::$texts[isset(self::$texts[$l]) ? $l : 'fr'][$key];
    }
}
