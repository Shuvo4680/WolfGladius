<?php

namespace App\Services;

use RuntimeException;

class ReportSigner
{
    /** @return array{sha256:string,signature:string,algorithm:string,signing_key_id:string} */
    public function sign(string $bytes): array
    {
        $privateKey = $this->privateKey();
        $details = openssl_pkey_get_details($privateKey);
        if (!is_array($details) || empty($details['key'])) {
            throw new RuntimeException('Could not derive the report verification public key.');
        }

        $publicKeyPem = (string) $details['key'];
        $keyId = hash('sha256', $publicKeyPem);
        $this->storeTrustedPublicKey($keyId, $publicKeyPem);

        $signature = '';
        if (!openssl_sign($bytes, $signature, $privateKey, OPENSSL_ALGO_SHA256)) {
            throw new RuntimeException('The report signature could not be created.');
        }

        return [
            'sha256' => hash('sha256', $bytes),
            'signature' => base64_encode($signature),
            'algorithm' => (string) config('wolfgladius.signature_algorithm'),
            'signing_key_id' => $keyId,
        ];
    }

    public function verify(string $bytes, ?string $expectedHash, ?string $signature, ?string $keyId): bool
    {
        if (!$expectedHash || !$signature || !$keyId || !preg_match('/^[a-f0-9]{64}$/', $keyId)) {
            return false;
        }
        if (!hash_equals($expectedHash, hash('sha256', $bytes))) {
            return false;
        }

        $publicPath = $this->publicKeyPath($keyId);
        $publicPem = is_file($publicPath) ? file_get_contents($publicPath) : false;
        if (!is_string($publicPem) || !hash_equals($keyId, hash('sha256', $publicPem))) {
            return false;
        }

        $key = openssl_pkey_get_public($publicPem);
        $decoded = base64_decode($signature, true);
        if ($key === false || $decoded === false) {
            return false;
        }

        return openssl_verify($bytes, $decoded, $key, OPENSSL_ALGO_SHA256) === 1;
    }

    private function privateKey(): \OpenSSLAsymmetricKey
    {
        $path = config('wolfgladius.signing_key_path');
        $directory = dirname($path);
        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new RuntimeException('Could not create the private key directory.');
        }

        if (!is_file($path)) {
            $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
            if ($key === false || !openssl_pkey_export($key, $pem)) {
                throw new RuntimeException('Could not generate the ECDSA signing key.');
            }
            if (file_put_contents($path, $pem, LOCK_EX) === false) {
                throw new RuntimeException('Could not persist the ECDSA signing key.');
            }
            @chmod($path, 0600);
        }

        $pem = file_get_contents($path);
        $key = $pem === false ? false : openssl_pkey_get_private($pem);
        if ($key === false) {
            throw new RuntimeException('The configured report signing private key is invalid.');
        }

        return $key;
    }

    private function storeTrustedPublicKey(string $keyId, string $publicPem): void
    {
        $directory = dirname(config('wolfgladius.signing_key_path'));
        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new RuntimeException('Could not create the trusted public-key directory.');
        }

        $path = $this->publicKeyPath($keyId);
        if (is_file($path)) {
            $existing = file_get_contents($path);
            if (!is_string($existing) || !hash_equals($keyId, hash('sha256', $existing))) {
                throw new RuntimeException('A trusted public-key file failed its fingerprint check.');
            }
            return;
        }

        if (file_put_contents($path, $publicPem, LOCK_EX) === false) {
            throw new RuntimeException('Could not persist the trusted report verification key.');
        }
        @chmod($path, 0600);
    }

    private function publicKeyPath(string $keyId): string
    {
        return dirname(config('wolfgladius.signing_key_path')).DIRECTORY_SEPARATOR.'report-signing-public-'.$keyId.'.pem';
    }
}
