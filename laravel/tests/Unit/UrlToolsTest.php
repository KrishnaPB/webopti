<?php

namespace Tests\Unit;

use App\Support\UrlTools;
use PHPUnit\Framework\TestCase;

final class UrlToolsTest extends TestCase
{
    public function test_normalization_drops_tracking_params_and_lowercases(): void
    {
        $a = UrlTools::normalize('HTTPS://Example.com:443/Path/?utm_source=x&b=2&a=1');
        $b = UrlTools::normalize('https://example.com/Path/?a=1&b=2');
        $this->assertSame($b['hash'], $a['hash']);
        $this->assertSame('https://example.com/Path/?a=1&b=2', $a['normalized']);
    }

    public function test_encoded_delimiters_and_repeated_query_keys_are_not_lost(): void
    {
        $result = UrlTools::normalize('https://example.test/?b=two%26three&a=1&a=2');
        $this->assertSame('https://example.test/?a=1&a=2&b=two%26three', $result['normalized']);
    }

    public function test_default_ports_are_dropped(): void
    {
        $this->assertSame(
            'http://example.com/a',
            UrlTools::normalize('http://example.com:80/a')['normalized']
        );
        $this->assertSame(
            'https://example.com:8080/a',
            UrlTools::normalize('https://example.com:8080/a')['normalized']
        );
    }

    public function test_directory_index_collapse(): void
    {
        $this->assertSame(
            UrlTools::normalize('https://example.com/')['hash'],
            UrlTools::normalize('https://example.com/index.html')['hash']
        );
    }

    public function test_word_count(): void
    {
        $this->assertSame(3, UrlTools::wordCount('one two three'));
        $this->assertSame(0, UrlTools::wordCount(''));
    }

    public function test_is_loopback_host(): void
    {
        $this->assertTrue(UrlTools::isLoopbackHost('localhost'));
        $this->assertTrue(UrlTools::isLoopbackHost('127.0.0.1'));
        $this->assertTrue(UrlTools::isLoopbackHost('[::1]'));
        $this->assertFalse(UrlTools::isLoopbackHost('example.com'));
    }

    public function test_normalize_text_strips_scripts_and_collapses_space(): void
    {
        $this->assertSame('hello <b>world</b>', UrlTools::normalizeText('  Hello   <b>world</b> '));
    }
}
