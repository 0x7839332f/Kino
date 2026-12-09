const messages = document.getElementById('messages');
let state;
let timer;

function render() {
  const minTime = Date.now() - state.duration * 1000;
  const visible = state.messages.filter(message => message.at > minTime);
  const rows = visible.map(message => {
    const row = document.createElement('p');
    const name = document.createElement('strong');
    name.textContent = message.name + ' ';
    row.append(name, document.createTextNode(message.text));
    return row;
  });
  messages.replaceChildren(...rows);
  clearTimeout(timer);
  if (visible.length) {
    const next = Math.min(...visible.map(message => message.at + state.duration * 1000));
    timer = setTimeout(render, Math.max(1, next - Date.now()));
  }
}

window.chatOverlay.watch(update => {
  state = update;
  document.documentElement.style.setProperty('--size', state.fontSize + 'px');
  messages.dataset.right = state.position.endsWith('right');
  messages.dataset.bottom = state.position.startsWith('bottom');
  render();
});
