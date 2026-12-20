const { applyCors } = require('./_cors');

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (applyCors(req, res, { methods: 'GET, OPTIONS', headers: 'Content-Type' })) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  return res.status(200).json({ ok: true, service: 'Aso AI (آسو إي آي) Online', status: 'Healthy' });
};
