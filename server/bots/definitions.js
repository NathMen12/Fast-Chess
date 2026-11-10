export const BOT_DEFINITIONS = Object.freeze([
  Object.freeze({
    id: 'apprenti',
    name: 'Apprenti',
    style: 'random',
    level: 1,
    elo: 650,
    symbolType: 'p',
    description: "Joue sans plan préétabli. Idéal pour découvrir l'échiquier sans pression."
  }),
  Object.freeze({
    id: 'pion-vif',
    name: 'Pion Vif',
    style: 'aggressive',
    level: 2,
    elo: 950,
    symbolType: 'n',
    description: "Aime les attaques directes, les captures et les rois exposés."
  }),
  Object.freeze({
    id: 'garde-noire',
    name: 'Garde Noire',
    style: 'defensive',
    level: 2,
    elo: 1100,
    symbolType: 'r',
    description: "Construit une forteresse, protège son roi et attend les erreurs."
  }),
  Object.freeze({
    id: 'stratege',
    name: 'Stratège',
    style: 'positional',
    level: 3,
    elo: 1350,
    symbolType: 'b',
    description: "Occupe le centre, développe ses pièces et cherche l'avantage durable."
  }),
  Object.freeze({
    id: 'tempete',
    name: 'Tempête',
    style: 'aggressive',
    level: 4,
    elo: 1650,
    symbolType: 'q',
    description: "Calcule plus loin, frappe vite et punit les coups imprécis."
  })
]);

const BOTS_BY_ID = new Map(BOT_DEFINITIONS.map((bot) => [bot.id, bot]));

export function getBotDefinition(botId) {
  return BOTS_BY_ID.get(botId) ?? null;
}

export function listBotDefinitions() {
  return BOT_DEFINITIONS.map((bot) => ({
    id: bot.id,
    name: bot.name,
    style: bot.style,
    level: bot.level,
    elo: bot.elo,
    symbolType: bot.symbolType,
    description: bot.description
  }));
}