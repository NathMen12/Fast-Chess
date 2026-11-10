import { api } from './api.js';
import { formatDate, setFormMessage } from './ui.js';

const usernameElement = document.getElementById('profile-username');
const metaElement = document.getElementById('profile-meta');
const eloElement = document.getElementById('profile-elo');
const sinceElement = document.getElementById('profile-since');
const message = document.getElementById('profile-message');

async function loadProfile() {
  try {
    const session = await api('/api/auth/me');
    if (!session?.user) {
      window.location.assign('/login?next=%2Fprofile');
      return;
    }

    const user = session.user;
    document.title = `${user.username} - Fast Chess`;
    usernameElement.textContent = user.username;
    metaElement.textContent = `Compte Fast Chess, ${user.elo} points ELO.`;
    eloElement.textContent = String(user.elo);
    sinceElement.textContent = formatDate(user.createdAt);
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  }
}

loadProfile();