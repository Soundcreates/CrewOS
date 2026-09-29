import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function loadMcpPostconditionVerifier(specifier, projectRoot) {
  if (!String(specifier || '').trim()) return null;
  const value = String(specifier).trim();
  const url = value.startsWith('file:') ? new URL(value) : pathToFileURL(resolve(projectRoot, value));
  const verifierModule = await import(url.href);
  const verifyMcpPostcondition = verifierModule.verifyMcpPostcondition || verifierModule.default?.verifyMcpPostcondition;
  const canVerifyMcpPostcondition = verifierModule.canVerifyMcpPostcondition || verifierModule.default?.canVerifyMcpPostcondition;
  if (typeof verifyMcpPostcondition !== 'function' || typeof canVerifyMcpPostcondition !== 'function') {
    throw new Error('MCP_VERIFIER_MODULE must export canVerifyMcpPostcondition(context) and verifyMcpPostcondition(context).');
  }
  return { canVerifyMcpPostcondition, verifyMcpPostcondition };
}
