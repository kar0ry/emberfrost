import { mountChatBar } from '../src/ui/chatbar';
import { mountDanmaku, sanitizeChat } from '../src/ui/danmaku';
import { findByClass, StubElement } from './domstub';
import { check, suite } from './harness';

export function runDanmakuTests(): void {
  suite('danmaku');

  check('trims and flattens whitespace', sanitizeChat('  这波  稳了 \n') === '这波 稳了');
  check('drops control characters', sanitizeChat('a\tb\r\nc') === 'a b c');
  check('rejects empty and non-string input', sanitizeChat('   ') === '' && sanitizeChat(null) === '');
  const long = sanitizeChat('x'.repeat(120));
  check('clamps long messages to 60 chars', long.length === 60 && long.endsWith('\u2026'), `${long.length}`);

  const layer = mountDanmaku(document.body as unknown as HTMLElement);
  check('layer starts hidden', layer.root.className.includes('hidden'), layer.root.className);
  layer.setVisible(true);
  check('layer can be shown', !layer.root.className.includes('hidden'), layer.root.className);

  check('empty messages are not queued', layer.push('   ') === false && layer.count() === 0);
  layer.push('第一发', 1);
  layer.push('第二发', 2);
  layer.push('第三发', 3);
  layer.push('第四发', 4);
  layer.push('第五发', 0);
  check('five messages queue up', layer.count() === 5, String(layer.count()));

  const items = findByClass(layer.root as unknown as StubElement, 'danmaku');
  check('each message renders an element', items.length === 5, String(items.length));
  check('message text survives', items[0]?.textContent === '第一发', String(items[0]?.textContent));
  check('messages are colored per sender', items[1]?.className.includes('dm-c2') === true, items[1]?.className);
  const tops = new Set(items.map((item) => item.style.top));
  check('messages spread across four lanes', tops.size === 4, JSON.stringify([...tops]));

  for (let i = 0; i < 30; i++) layer.push(`刷屏${i}`, i);
  check('active messages are capped', layer.count() <= 24, String(layer.count()));

  layer.clear();
  check('clear empties the layer', layer.count() === 0 && findByClass(layer.root as unknown as StubElement, 'danmaku').length === 0);
  layer.destroy();

  const sent: string[] = [];
  const bar = mountChatBar(document.body as unknown as HTMLElement, (text) => sent.push(text));
  check('chat bar starts hidden', bar.root.className.includes('hidden'), bar.root.className);
  bar.setVisible(true);
  check('chat bar can be shown', !bar.root.className.includes('hidden'), bar.root.className);
  bar.submit();
  check('an empty chat bar sends nothing', sent.length === 0);
  bar.input.value = '  集火左边开关  ';
  bar.submit();
  check('submit sends the trimmed text', sent.length === 1 && sent[0] === '集火左边开关', JSON.stringify(sent));
  check('submit clears the field', bar.input.value === '');
  bar.input.value = '回车发送';
  bar.input.dispatchEvent({ type: 'keydown', key: 'Enter' } as unknown as Event);
  check('enter sends too', sent.length === 2 && sent[1] === '回车发送', JSON.stringify(sent));
  bar.destroy();
}
