<?php
/**
 * Djaber pour PrestaShop — relie la boutique à Djaber : produits, quantités, commandes et statuts, dans les deux sens.
 *
 * @author  Djaber
 * @license AFL-3.0
 */
if (!defined('_PS_VERSION_')) {
    exit;
}

require_once __DIR__ . '/classes/DjaberLink.php';
require_once __DIR__ . '/classes/DjaberShop.php';
require_once __DIR__ . '/classes/DjaberTexts.php';

class Djaber extends Module
{
    const PRODUCT_HOOKS = [
        'actionProductSave', 'actionObjectProductUpdateAfter', 'actionObjectProductDeleteAfter',
        'actionObjectCombinationAddAfter', 'actionObjectCombinationUpdateAfter', 'actionObjectCombinationDeleteAfter',
        'actionObjectSpecificPriceAddAfter', 'actionObjectSpecificPriceUpdateAfter', 'actionObjectSpecificPriceDeleteAfter',
        'actionObjectImageAddAfter', 'actionObjectImageDeleteAfter',
    ];
    const ORDER_HOOKS = ['actionValidateOrder', 'actionObjectOrderUpdateAfter', 'actionOrderHistoryAddAfter', 'actionObjectOrderDetailAddAfter', 'actionObjectOrderDetailUpdateAfter', 'actionObjectOrderDetailDeleteAfter'];

    public function __construct()
    {
        $this->name = 'djaber';
        $this->tab = 'administration';
        $this->version = '1.0.0';
        $this->author = 'Djaber';
        $this->need_instance = 0;
        $this->bootstrap = true;
        $this->ps_versions_compliancy = ['min' => '1.7.6.0', 'max' => '8.99.99'];
        parent::__construct();
        $this->displayName = 'Djaber';
        $this->description = DjaberTexts::get('about');
    }

    public function install()
    {
        return parent::install()
            && DjaberLink::createTables()
            && $this->registerHook(array_merge(self::PRODUCT_HOOKS, self::ORDER_HOOKS, ['actionUpdateQuantity', 'actionEmailSendBefore']));
    }

    public function uninstall()
    {
        DjaberLink::dropTables();
        foreach (['DJABER_CONNECTION', 'DJABER_LAST', 'DJABER_CLOCK'] as $k) {
            Configuration::deleteByName($k);
        }

        return parent::uninstall();
    }

    // --- what changed -------------------------------------------------------------------------------------------------

    private function product($params)
    {
        $o = isset($params['object']) ? $params['object'] : null;
        $id = isset($params['id_product']) ? $params['id_product'] : ($o instanceof Product ? $o->id : ($o && isset($o->id_product) ? $o->id_product : 0));
        DjaberLink::mark('product', $id);
    }

    private function order($params)
    {
        if (isset($params['order']) && $params['order'] instanceof Order) {
            $id = $params['order']->id;
        } elseif (isset($params['order_history'])) {
            $id = $params['order_history']->id_order;
        } else {
            $o = isset($params['object']) ? $params['object'] : null;
            $id = $o instanceof Order ? $o->id : ($o && isset($o->id_order) ? $o->id_order : 0);
        }
        DjaberLink::mark('order', $id);
    }

    public function hookActionProductSave($p) { $this->product($p); }
    public function hookActionObjectProductUpdateAfter($p) { $this->product($p); }
    public function hookActionObjectProductDeleteAfter($p) { $this->product($p); }
    public function hookActionObjectCombinationAddAfter($p) { $this->product($p); }
    public function hookActionObjectCombinationUpdateAfter($p) { $this->product($p); }
    public function hookActionObjectCombinationDeleteAfter($p) { $this->product($p); }
    public function hookActionObjectSpecificPriceAddAfter($p) { $this->product($p); }
    public function hookActionObjectSpecificPriceUpdateAfter($p) { $this->product($p); }
    public function hookActionObjectSpecificPriceDeleteAfter($p) { $this->product($p); }
    public function hookActionObjectImageAddAfter($p) { $this->product($p); }
    public function hookActionObjectImageDeleteAfter($p) { $this->product($p); }

    public function hookActionValidateOrder($p) { $this->order($p); }
    public function hookActionObjectOrderUpdateAfter($p) { $this->order($p); }
    public function hookActionOrderHistoryAddAfter($p) { $this->order($p); }
    public function hookActionObjectOrderDetailAddAfter($p) { $this->order($p); }
    public function hookActionObjectOrderDetailUpdateAfter($p) { $this->order($p); }
    public function hookActionObjectOrderDetailDeleteAfter($p) { $this->order($p); }

    /** A quantity is read with the others: it only needs a ring. */
    public function hookActionUpdateQuantity($p)
    {
        DjaberLink::ringLater();
    }

    /** Djaber talks to the customer: the shop sends no e-mail for what comes from it. */
    public function hookActionEmailSendBefore($p)
    {
        return DjaberLink::$byDjaber ? false : true;
    }

    // --- settings page --------------------------------------------------------------------------------------------------

    public function getContent()
    {
        $out = '';
        if (Tools::isSubmit('djaber_connect')) {
            $c = DjaberLink::readKey(Tools::getValue('djaber_key'));
            if (!$c) {
                $out .= $this->displayError(DjaberTexts::get('bad_key'));
            } elseif (DjaberShop::currency() !== 'DZD') {
                $out .= $this->displayError(DjaberTexts::get('currency'));
            } else {
                // saved first: Djaber may read the shop as soon as it is told
                $before = (string) Configuration::get('DJABER_CONNECTION');
                DjaberLink::save($c);
                $r = DjaberLink::hello($c);
                if ($r === true) {
                    $out .= $this->displayConfirmation(DjaberTexts::get('connected'));
                } else {
                    $before ? Configuration::updateValue('DJABER_CONNECTION', $before) : Configuration::deleteByName('DJABER_CONNECTION');
                    $out .= $this->displayError(htmlspecialchars($r, ENT_QUOTES, 'UTF-8'));
                }
            }
        } elseif (Tools::isSubmit('djaber_disconnect')) {
            foreach (['DJABER_CONNECTION', 'DJABER_LAST', 'DJABER_CLOCK'] as $k) {
                Configuration::deleteByName($k);
            }
            $out .= $this->displayConfirmation(DjaberTexts::get('gone'));
        }
        if (!Configuration::get('PS_STOCK_MANAGEMENT')) {
            $out .= $this->displayWarning(DjaberTexts::get('stock'));
        }
        $e = function ($k) {
            return htmlspecialchars(DjaberTexts::get($k), ENT_QUOTES, 'UTF-8');
        };
        $last = (int) Configuration::get('DJABER_LAST');
        $action = htmlspecialchars(AdminController::$currentIndex . '&configure=djaber&token=' . Tools::getAdminTokenLite('AdminModules'), ENT_QUOTES, 'UTF-8');
        $out .= '<div class="panel"><div class="panel-heading">Djaber</div><p>' . $e('intro') . '</p><form method="post" action="' . $action . '">';
        if (DjaberLink::connection()) {
            $out .= '<p><strong style="color:#00752f">● ' . $e('connected') . '</strong><br>' . ($last ? htmlspecialchars(sprintf(DjaberTexts::get('last'), date('d/m/Y H:i', $last)), ENT_QUOTES, 'UTF-8') : $e('never')) . '</p>'
                . '<button class="btn btn-default" name="djaber_disconnect" value="1">' . $e('disconnect') . '</button>';
        } else {
            $out .= '<p>' . $e('steps') . '</p><div class="form-group"><label for="djaber-key">' . $e('key') . '</label>'
                . '<textarea id="djaber-key" name="djaber_key" rows="4" class="form-control" dir="ltr" placeholder="DJ1.…" required autocomplete="off"></textarea></div>'
                . '<button class="btn btn-primary" name="djaber_connect" value="1">' . $e('connect') . '</button>';
        }

        return $out . '</form></div>';
    }
}
