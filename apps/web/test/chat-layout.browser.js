// Run in an authenticated browser on /chat with a conversation selected.
(async () => {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const histories = [...document.querySelectorAll('[data-message-history]')];
  assert(histories.length > 0, 'Select a conversation before running this check');
  const results = [];
  for (const history of histories) {
    const name = history.dataset.messageHistory;
    const composer = document.querySelector(`[data-chat-composer="${name}"]`);
    assert(composer, `Missing ${name} composer`);
    const initial = composer.getBoundingClientRect();
    const oldScroll = history.scrollTop;
    const sample = history.querySelector('article');
    assert(sample, 'Use a conversation with at least one message');
    const messages = Array.from({ length: 80 }, () => sample.cloneNode(true));
    try {
      history.append(...messages);
      await new Promise(requestAnimationFrame);
      const after = composer.getBoundingClientRect();
      assert(Math.abs(initial.top - after.top) < 1, `${name} composer moved as history grew`);
      assert(after.bottom <= innerHeight + 1, `${name} composer extends below the viewport`);
      assert(history.scrollHeight > history.clientHeight, `${name} history does not scroll`);
      history.scrollTop = history.scrollHeight;
      await new Promise(requestAnimationFrame);
      assert(history.scrollTop > 0, `${name} history cannot be scrolled`);
      assert(Math.abs(composer.getBoundingClientRect().top - initial.top) < 1, `${name} composer scrolls with messages`);
      results.push({ pane: name, historyScrolls: true, composerFixed: true, composerBottom: after.bottom, viewportHeight: innerHeight });
    } finally {
      messages.forEach(message => message.remove());
      history.scrollTop = oldScroll;
    }
  }
  assert(document.documentElement.scrollWidth <= innerWidth + 1, 'Page overflows horizontally');
  assert(document.body.scrollHeight <= innerHeight + 1, 'Page grows instead of its message panes');
  return results;
})()
