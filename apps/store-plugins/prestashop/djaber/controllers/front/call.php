<?php
/** The one address Djaber calls. Every call is signed; anything else gets 401. */
if (!defined('_PS_VERSION_')) {
    exit;
}

class DjaberCallModuleFrontController extends ModuleFrontController
{
    public $ajax = true;

    // the call must be answered even when the shop is in maintenance, and never redirected
    protected function displayMaintenancePage()
    {
    }
    protected function displayRestrictedCountryPage()
    {
    }
    protected function geolocationManagement($defaultCountry)
    {
        return false;
    }
    protected function sslRedirection()
    {
    }
    protected function canonicalRedirection($canonical_url = '')
    {
    }

    private function answer($status, $data)
    {
        while (ob_get_level()) {
            ob_end_clean();
        }
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode($data, JSON_PARTIAL_OUTPUT_ON_ERROR);
        exit;
    }

    public function postProcess()
    {
        $body = (string) file_get_contents('php://input');
        $c = DjaberLink::connection();
        $who = isset($_SERVER['HTTP_X_DJABER_CONNECTION']) ? (string) $_SERVER['HTTP_X_DJABER_CONNECTION'] : '';
        $sig = isset($_SERVER['HTTP_X_DJABER_SIGNATURE']) ? (string) $_SERVER['HTTP_X_DJABER_SIGNATURE'] : '';
        if (!$c || !hash_equals($c['c'], $who) || !DjaberLink::verify($body, $sig)) {
            $this->answer(401, ['ok' => false, 'error' => ['code' => 'auth', 'message' => 'signature refused']]);
        }
        $in = json_decode($body, true);
        if (!is_array($in) || empty($in['action'])) {
            $this->answer(400, ['ok' => false, 'error' => ['code' => 'invalid', 'message' => 'unreadable request']]);
        }
        DjaberLink::$byDjaber = true;
        @set_time_limit(120);
        try {
            $data = DjaberShop::handle((string) $in['action'], $in);
        } catch (Throwable $e) {
            Db::getInstance()->execute('ROLLBACK');
            $this->answer(200, ['ok' => false, 'error' => ['code' => 'refused', 'message' => strip_tags($e->getMessage())]]);
        }
        Configuration::updateValue('DJABER_LAST', time());
        $this->answer(200, ['ok' => true, 'data' => $data]);
    }
}
