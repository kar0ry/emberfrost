import { CHAT_MAX_LEN, sanitizeChat } from './danmaku';

export interface ChatBarHandle {
  root: HTMLDivElement;
  input: HTMLInputElement;
  button: HTMLButtonElement;
  setVisible: (visible: boolean) => void;
  submit: () => void;
  destroy: () => void;
}

const BAR_CLASS = 'chatbar';

export function mountChatBar(container: HTMLElement, onSend: (text: string) => void): ChatBarHandle {
  const bar = document.createElement('div');
  bar.className = `${BAR_CLASS} hidden`;

  const input = document.createElement('input');
  input.className = 'chat-input';
  input.type = 'text';
  input.maxLength = CHAT_MAX_LEN;
  input.placeholder = '发条弹幕\u2026';
  input.autocapitalize = 'off';
  input.spellcheck = false;

  const button = document.createElement('button');
  button.className = 'chat-send';
  button.type = 'button';
  button.textContent = '\u53d1\u9001';

  const submit = (): void => {
    const text = sanitizeChat(input.value);
    if (!text) return;
    input.value = '';
    onSend(text);
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  });
  button.addEventListener('click', submit);

  bar.appendChild(input);
  bar.appendChild(button);
  container.appendChild(bar);

  return {
    root: bar,
    input,
    button,
    setVisible: (visible: boolean) => {
      bar.className = visible ? BAR_CLASS : `${BAR_CLASS} hidden`;
    },
    submit,
    destroy: () => bar.remove(),
  };
}
