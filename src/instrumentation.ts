export async function register() {
  if (
    process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.NEXT_PHASE !== 'phase-production-build' &&
    process.env.NODE_ENV !== 'test'
  ) {
    const { startMaintenanceScheduler } = await import('@/lib/scheduler');
    startMaintenanceScheduler();
  }
}
