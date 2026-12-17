import { api, loginUrlForCurrentPage } from './api.js';
import {
  clearFormMessage,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';

const pathParts = window.location.pathname.split('/').filter(Boolean);
const groupId = decodeURIComponent(pathParts[1] ?? '');
const back = document.getElementById('group-game-back');
const groupName = document.getElementById('group-game-group-name');
const form = document.getElementById('group-game-create-form');
const opponent = document.getElementById('game-opponent');
const rated = document.getElementById('game-rated');
const timeControl = document.getElementById('game-time-control');
const color = document.getElementById('game-color');
const botField = document.getElementById('game-bot-field');
const botSelect = document.getElementById('game-bot');
const message = document.getElementById('group-game-message');
const submit = document.getElementById('group-game-submit');

let humanRated = rated.value;
let humanTimeControl = timeControl.value;

function syncBotFields() {
  const isBot = opponent.value === 'bot';
  botField.hidden = !isBot;
  botSelect.disabled = !isBot;
  rated.disabled = isBot;
  timeControl.disabled = isBot;
  if (isBot) {
    if (rated.value !== 'false') humanRated = rated.value;
    if (timeControl.value !== 'none') humanTimeControl = timeControl.value;
    rated.value = 'false';
    timeControl.value = 'none';
  } else {
    rated.value = humanRated;
    timeControl.value = humanTimeControl;
  }
  rated.title = isBot ? 'Les parties contre bot ne sont pas classées.' : '';
  timeControl.title = isBot ? 'Les bots jouent sans pendule.' : '';
}

async function init() {
  if (!groupId) {
    window.location.assign('/groups');
    return;
  }

  back.href = `/groups/${groupId}`;

  try {
    const groupData = await api(`/api/groups/${groupId}`);
    groupName.textContent = `Groupe : ${groupData.group.name}`;
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    if (error.status === 403) {
      window.location.assign('/groups');
      return;
    }
    setFormMessage(message, error.message, 'error');
    return;
  }

  try {
    const bots = await api('/api/bots');
    for (const bot of bots.bots ?? []) {
      const option = document.createElement('option');
      option.value = bot.id;
      option.textContent = `${bot.name} · ${bot.style}`;
      botSelect.append(option);
    }
    if (botSelect.options.length > 0) {
      botSelect.value = botSelect.options[0].value;
    }
  } catch {
    // Le bot reste facultatif.
  }

  syncBotFields();
  opponent.addEventListener('change', syncBotFields);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearFormMessage(message);
    if (!form.reportValidity()) return;

    setButtonBusy(submit, true, 'Création...');
    try {
      const data = await api(`/api/groups/${groupId}/games`, {
        method: 'POST',
        body: {
          opponent: opponent.value,
          rated: opponent.value === 'bot' ? false : rated.value === 'true',
          timeControl: opponent.value === 'bot' ? 'none' : timeControl.value,
          color: color.value,
          botId: opponent.value === 'bot' ? botSelect.value : undefined
        }
      });
      showToast(
        data.game.status === 'waiting' ? 'Partie en attente créée.' : 'Partie lancée.',
        'success'
      );
      if (data.game.status === 'waiting') {
        window.location.assign(`/groups/${groupId}/games/waiting`);
      } else {
        window.location.assign(`/game/${data.game.id}`);
      }
    } catch (error) {
      setFormMessage(message, error.message, 'error');
      setButtonBusy(submit, false);
    }
  });
}

void init();