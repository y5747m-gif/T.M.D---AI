const { applyCors } = require('./_cors');
const { getGroqApiKeys } = require('./_groq-keys');
const { isGroupChatConfigured, isGroupVisionConfigured } = require('./_group');

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (applyCors(req, res, { methods: 'GET, OPTIONS' })) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  return res.status(200).json({
    ok: true,
    service: 'ASO (آسو الأذرع الأخطبوطية) Online',
    status: 'Healthy',
    providers: {
      groq: getGroqApiKeys().length > 0,
      minimax: Boolean(String(process.env.MINIMAX_API_KEY || '').trim()),
      group: isGroupChatConfigured(),
      groupVision: isGroupVisionConfigured(),
    },
  });
};
