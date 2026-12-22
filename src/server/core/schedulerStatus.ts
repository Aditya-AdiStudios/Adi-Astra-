let workflowSchedulerRunning = false;
let auteAutomationSchedulerRunning = false;
let auteAutomationExecutorRegistered = false;

export function setWorkflowSchedulerRunning(running: boolean): void {
  workflowSchedulerRunning = Boolean(running);
}

export function isWorkflowSchedulerRunningStatus(): boolean {
  return workflowSchedulerRunning;
}

export function setAuteAutomationSchedulerRunning(running: boolean): void {
  auteAutomationSchedulerRunning = Boolean(running);
}

export function isAuteAutomationSchedulerRunningStatus(): boolean {
  return auteAutomationSchedulerRunning;
}

export function setAuteAutomationExecutorRegistered(registered: boolean): void {
  auteAutomationExecutorRegistered = Boolean(registered);
}

export function isAuteAutomationExecutorRegisteredStatus(): boolean {
  return auteAutomationExecutorRegistered;
}
