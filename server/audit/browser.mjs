// Render a network-isolated snapshot, not a synthetic visit credited as real CWV.
// No target JavaScript, cookies, iframe navigations or remote subresources run.
import * as cheerio from 'cheerio';
import puppeteer from 'puppeteer-core';
import axe from 'axe-core';
export async function layout(html, css, url) {
  if (!process.env.CHROME_BIN) return { status: 'Chrome not configured' };
  const $ = cheerio.load(html);
  $('script,iframe,object,embed,base,link,meta[http-equiv],svg,math,template').remove();
  $('*').each((_, e) => {
    for (const key of Object.keys(e.attribs || {}))
      if (/^on|^(?:src|srcset|href|action|formaction|background|poster|data)$/i.test(key)) {
        if (e.name === 'a' && key === 'href') $(e).attr('href', '#');
        else $(e).removeAttr(key);
      }
  });
  $('head').prepend(
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">",
  );
  let browser;
  try {
    const args = ['--disable-dev-shm-usage', '--disable-background-networking', '--disable-gpu'];
    // Only for a known local test fixture in sandbox-less CI. Production keeps Chrome's sandbox.
    if (
      process.env.WEBOPTI_FIXTURE_BROWSER === '1' &&
      ['localhost', '127.0.0.1'].includes(new URL(url).hostname)
    )
      args.push('--no-sandbox');
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME_BIN,
      headless: true,
      args,
      pipe: true,
      timeout: 25000,
      protocolTimeout: 40000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH || '',
      },
    });
    const page = await browser.newPage();
    await page.bringToFront();
    await page.setViewport({ width: 375, height: 812, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.setRequestInterception(true);
    page.on('request', (r) => r.abort().catch(() => {}));
    await page.setContent($.html(), { waitUntil: 'domcontentloaded', timeout: 5000 });
    // External CSS already sampled by the crawler; inject as text, never as HTML.
    for (const text of css)
      await page.evaluate((t) => {
        const style = document.createElement('style');
        style.textContent = t;
        document.head.append(style);
      }, text);
    const metrics = await page.evaluate(() => {
      const visible = (e) => {
        const b = e.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden';
      };
      const nodes = [...document.querySelectorAll('body *')].slice(0, 4000).filter(visible);
      const targets = nodes
        .filter((e) => e.matches('button,a[href],input:not([type=hidden]),select,textarea,[role=button]'))
        .slice(0, 300);
      const rects = targets.map((e) => e.getBoundingClientRect());
      const smallCrowded = rects.filter(
        (r, i) =>
          (r.width < 48 || r.height < 48) &&
          rects.some(
            (b, j) =>
              i !== j &&
              Math.hypot(
                Math.max(0, r.left - b.right, b.left - r.right),
                Math.max(0, r.top - b.bottom, b.top - r.bottom),
              ) < 8,
          ),
      ).length;
      const animations = nodes.filter(
        (e) =>
          getComputedStyle(e).animationName !== 'none' &&
          parseFloat(getComputedStyle(e).animationDuration) > 0,
      ).length;
      const rules = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.selectorText);
      const styleRules = rules.map((r) => r.selectorText);
      const fixedWidth = rules
        .filter((r) => /^[\d.]+px$/.test(r.style.width) || /^[\d.]+px$/.test(r.style.minWidth))
        .map((r) => r.selectorText);
      const hover = rules
        .filter((r) => r.style.display || r.style.visibility || r.style.opacity || r.style.pointerEvents)
        .map((r) => r.selectorText)
        .find(
          (s) =>
            s.includes(':hover') &&
            !s.includes(':focus') &&
            !styleRules.some((t) => t.includes(':focus') && t.split(':focus')[0] === s.split(':hover')[0]),
        );
      return {
        viewport: 375,
        layoutWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        undersized: rects.filter((b) => b.width < 24 || b.height < 24).length,
        smallCrowded,
        bodyFontPx: parseFloat(getComputedStyle(document.body).fontSize),
        wide: nodes.filter(
          (e) =>
            e.getBoundingClientRect().width > 375 &&
            (/\b\d+(?:\.\d+)?px\b/.test(e.style.width || e.getAttribute('width') + 'px') ||
              fixedWidth.some((s) => e.matches(s))),
        ).length,
        overlays: nodes.filter((e) => {
          const s = getComputedStyle(e),
            r = e.getBoundingClientRect();
          return (
            s.position === 'fixed' &&
            Number(s.zIndex) >= 999 &&
            r.width * r.height > 375 * 812 * 0.4 &&
            e.querySelector('button,a[href]')
          );
        }).length,
        smallInputs: targets.filter(
          (e) =>
            e.matches('input:not([type=checkbox]):not([type=radio]),select,textarea') &&
            parseFloat(getComputedStyle(e).fontSize) < 16,
        ).length,
        animations,
        hover: hover?.slice(0, 160) ?? null,
      };
    });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    metrics.reducedAnimations = await page.evaluate(
      () =>
        [...document.querySelectorAll('body *')]
          .slice(0, 4000)
          .filter(
            (e) =>
              getComputedStyle(e).animationName !== 'none' &&
              parseFloat(getComputedStyle(e).animationDuration) > 0.001,
          ).length,
    );
    await page.evaluate(axe.source);
    const axeResult = await page.evaluate(async () => {
      const r = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        // Results are persisted as bounded rule IDs/selectors, never raw page HTML.
        resultTypes: ['violations', 'incomplete'],
      });
      return {
        version: r.testEngine.version,
        violations: r.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          count: v.nodes.length,
          selectors: v.nodes.slice(0, 3).map((n) => n.target.map((x) => String(x).slice(0, 180))),
        })),
        needsReview: r.incomplete.map((v) => v.id),
      };
    });
    return {
      status: 'measured',
      source: 'Chromium snapshot + axe-core',
      ...metrics,
      axe: axeResult,
      violations: axeResult.violations,
    };
  } catch (e) {
    const reason = String(e.message).split('\n')[0].slice(0, 180);
    return { status: `browser unavailable: ${reason}` };
  } finally {
    await browser?.close().catch(() => {});
  }
}
