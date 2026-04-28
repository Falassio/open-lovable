import { NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';

declare global {
  var activeSandboxProvider: any;
  var sandboxData: any;
  var existingFiles: Set<string>;
}

export async function GET() {
  try {
    // Check sandbox manager first, then fall back to global state
    const provider = sandboxManager.getActiveProvider() || global.activeSandboxProvider;
    const sandboxExists = !!provider;

    let sandboxHealthy = false;
    let sandboxInfo = null;
    let sandboxErrorCode: string | null = null;
    let sandboxErrorMessage: string | null = null;

    if (sandboxExists && provider) {
      try {
        // Check if sandbox is healthy by getting its info
        const providerInfo = provider.getSandboxInfo();
        sandboxInfo = {
          sandboxId: providerInfo?.sandboxId || global.sandboxData?.sandboxId,
          url: providerInfo?.url || global.sandboxData?.url,
          filesTracked: global.existingFiles ? Array.from(global.existingFiles) : [],
          lastHealthCheck: new Date().toISOString()
        };

        // NEW: Actually try to fetch the sandbox URL to detect 410/502
        if (sandboxInfo.url) {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 2000);
            const ping = await fetch(sandboxInfo.url, {
              method: 'GET',
              signal: controller.signal,
              cache: 'no-store'
            });
            clearTimeout(timeoutId);
            sandboxHealthy = ping.ok || ping.status === 404; // 404 is okay (index.html might not be there yet)
            if (ping.status === 410 || ping.status === 502) {
              sandboxHealthy = false;
              sandboxErrorMessage = await ping.text().catch(() => `Sandbox returned ${ping.status}`);
              sandboxErrorCode = sandboxErrorMessage.includes('SANDBOX_NOT_LISTENING')
                ? 'SANDBOX_NOT_LISTENING'
                : `HTTP_${ping.status}`;
              console.warn(`[sandbox-status] Sandbox returned ${ping.status}`);
            }
          } catch (e) {
            sandboxHealthy = false;
            sandboxErrorMessage = e instanceof Error ? e.message : 'Sandbox network ping failed';
            console.error('[sandbox-status] Network ping failed:', e);
          }
        } else {
          sandboxHealthy = !!providerInfo;
        }
      } catch (innerError) {
        console.error('[sandbox-status] Inner health check failed:', innerError);
        sandboxHealthy = false;
      }
    }
    
    return NextResponse.json({
      success: true,
      active: sandboxExists,
      healthy: sandboxHealthy,
      sandboxData: sandboxInfo,
      errorCode: sandboxErrorCode,
      error: sandboxErrorMessage,
      message: sandboxHealthy 
      ? 'Sandbox is active and healthy' 
      : sandboxExists 
        ? 'Sandbox exists but is not responding' 
        : 'No active sandbox'
    });
    
  } catch (error) {
    console.error('[sandbox-status] Error:', error);
    return NextResponse.json({ 
      success: false,
      active: false,
      error: (error as Error).message 
    }, { status: 500 });
  }
}
