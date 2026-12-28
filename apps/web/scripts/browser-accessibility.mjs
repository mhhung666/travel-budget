import assert from 'node:assert/strict';
import axe from 'axe-core';

export async function checkAccessibility(tab, stage, selector) {
  if (!(await tab.evaluate(() => !!window.axe))) await tab.addScriptTag({ content: axe.source });
  const violations = await tab.evaluate(async (selector) => {
    const scope = selector ? document.querySelector(selector) : document;
    if (!scope) throw new Error('Missing accessibility scope: ' + selector);
    const { violations } = await window.axe.run(scope, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
    });
    return violations.map(({ id, nodes }) => [id, nodes.map((n) => [n.target, n.failureSummary])]);
  }, selector);
  assert.deepEqual(violations, [], `${stage} accessibility: ${JSON.stringify(violations)}`);
}
