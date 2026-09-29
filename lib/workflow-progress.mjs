export function completedWorkflowSteps(result, stepIndex) {
  let value = result;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { value = null; }
  }
  const completed = Math.max(0, Math.trunc(Number(stepIndex) || 0));
  return Array.isArray(value?.steps) ? value.steps.filter((step) => Number.isInteger(step?.step) && step.step < completed) : [];
}

export function workflowProgress(goal, steps) {
  return { goal, steps, verified: false };
}
