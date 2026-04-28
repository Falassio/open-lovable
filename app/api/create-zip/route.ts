import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';

export async function POST(request: NextRequest) {
  try {
    const { sandboxId } = await request.json().catch(() => ({}));
    
    // Try to get provider from manager or fallback to global Legacy state
    let provider = sandboxId ? await sandboxManager.getOrCreateProvider(sandboxId) : sandboxManager.getActiveProvider();
    
    if (!provider && (global as any).activeSandboxProvider) {
      provider = (global as any).activeSandboxProvider;
    }

    if (!provider) {
      return NextResponse.json({ 
        success: false, 
        error: 'No active sandbox' 
      }, { status: 400 });
    }
    
    console.log('[create-zip] Creating project zip for sandbox:', sandboxId || 'active');
    
    // Create tarball in sandbox using standard commands through the provider
    // Note: Vercel provider maps paths to /vercel/sandbox
    const tarResult = await provider.runCommand('tar -czf /tmp/project.tar.gz --exclude="node_modules" --exclude=".git" --exclude=".next" --exclude="dist" --exclude="build" --exclude="*.log" .');
    
    if (!tarResult.success) {
      throw new Error(`Failed to create archive: ${tarResult.stderr}`);
    }
    
    const sizeResult = await provider.runCommand("ls -la /tmp/project.tar.gz | awk '{print $5}'");
    const fileSize = sizeResult.stdout.trim();
    console.log(`[create-zip] Created project.tar.gz (${fileSize} bytes)`);
    
    // Read the file and convert to base64
    const readResult = await provider.runCommand('base64 /tmp/project.tar.gz');
    
    if (!readResult.success) {
      throw new Error(`Failed to read archive file: ${readResult.stderr}`);
    }
    
    const base64Content = readResult.stdout.trim().replace(/\s/g, '');
    
    // Create a data URL for download
    const dataUrl = `data:application/gzip;base64,${base64Content}`;
    
    return NextResponse.json({
      success: true,
      dataUrl,
      fileName: 'lovable-project.tar.gz',
      message: 'Archive created successfully'
    });
    
  } catch (error) {
    console.error('[create-zip] Error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: error instanceof Error ? error.message : 'Failed to create zip' 
      }, 
      { status: 500 }
    );
  }
}