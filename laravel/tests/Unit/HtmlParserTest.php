<?php

namespace Tests\Unit;

use App\Services\Crawler\HtmlParser;
use App\Services\Crawler\RobotsPolicy;
use PHPUnit\Framework\TestCase;

final class HtmlParserTest extends TestCase
{
    public function test_icon_rel_and_selector_union_follow_document_order(): void
    {
        $p = new HtmlParser('<link rel="shortcut icon" href="icon.png"><h2>First</h2><h1>Second</h1>');
        $this->assertCount(1, $p->elements('link[rel="shortcut icon"],link[rel~="icon"]'));
        $this->assertSame(['First','Second'], array_map(fn ($h) => $p->text($h), $p->elements('h1,h2')));
    }

    public function test_body_text_excludes_document_title_and_script_source(): void
    {
        $doc = new HtmlParser('<html><head><title>Not content</title></head><body><h1>Hello</h1><p>world</p><script>not content</script></body></html>');
        $this->assertSame('Hello world', $doc->bodyText());
    }

    public function test_robots_longest_specific_rule_wins(): void
    {
        $p = new RobotsPolicy("User-agent: *\nDisallow: /\nUser-agent: WebOptiBot\nDisallow: /draft*\nAllow: /draft-public$\n");
        $this->assertTrue($p->allows('https://example.test/'));
        $this->assertTrue($p->allows('https://example.test/draft-public'));
        $this->assertFalse($p->allows('https://example.test/draft-private'));
        $this->assertFalse($p->allows('https://example.test/draft-public?x'));
    }
}
