import { NextRequest, NextResponse } from 'next/server';

import { sandboxManager } from '@/lib/sandbox/sandbox-manager';

// Get active sandbox from global state (in production, use a proper state management solution)
declare global {
  var activeSandbox: any;
}

export async function POST(request: NextRequest) {
  try {
    const { command } = await request.json();
    
    if (!command) {
      return NextResponse.json({ 
        success: false, 
        error: 'Command is required' 
      }, { status: 400 });
    }
    
    // Get or create active provider
    const provider = await sandboxManager.getOrCreateActiveProvider();
    if (!provider) {
      return NextResponse.json({ 
        success: false, 
        error: 'Failed to get or create an active sandbox' 
      }, { status: 500 });
    }
    
    console.log(`[run-command] Executing: ${command}`);
    
    // Parse command and arguments
    const commandParts = command.trim().split(/\s+/);
    const cmd = commandParts[0];
    const args = commandParts.slice(1);
    
    // Execute command using provider
    const result = await provider.runCommand(command);
    
    const output = [
      result.stdout ? `STDOUT:\n${result.stdout}` : '',
      result.stderr ? `\nSTDERR:\n${result.stderr}` : '',
      `\nExit code: ${result.exitCode}`
    ].filter(Boolean).join('');
    
    return NextResponse.json({
      success: true,
      output,
      exitCode: result.exitCode,
      message: result.exitCode === 0 ? 'Command executed successfully' : 'Command completed with non-zero exit code'
    });
    
  } catch (error) {
    console.error('[run-command] Error:', error);
    return NextResponse.json({ 
      success: false, 
      error: (error as Error).message 
    }, { status: 500 });
  }
}