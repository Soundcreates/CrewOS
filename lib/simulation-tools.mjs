function refundInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Refund input must be an object.');
  const amount = Number(input.amount);
  const currency = String(input.currency ?? '').trim().toUpperCase();
  const caseId = String(input.caseId ?? '').trim();
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw new Error('Refund amount must be greater than 0 and no more than 1,000,000.');
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Currency must be a three-letter code.');
  if (!caseId || caseId.length > 100 || /[\0\r\n]/.test(caseId)) throw new Error('Case ID must be non-empty text up to 100 characters.');
  return { amount, currency, caseId };
}

export function executeSimulatedRefund(input, runId, stepIndex) {
  const { amount, currency, caseId } = refundInput(input);
  return { ok: true, simulated: true, refundId: `${runId}:${stepIndex}`, caseId, amount, currency, status: 'simulated' };
}

export function verifySimulatedRefund(input, output) {
  const expected = refundInput(input);
  const verified = Boolean(output?.ok === true && output.simulated === true && output.status === 'simulated' && output.caseId === expected.caseId && Number(output.amount) === expected.amount && output.currency === expected.currency && typeof output.refundId === 'string' && output.refundId.length > 0);
  return { verified, evidence: verified ? { refundId: output.refundId, caseId: output.caseId, amount: expected.amount, currency: expected.currency, status: output.status, simulated: true } : { simulated: true, invalidResult: true } };
}
