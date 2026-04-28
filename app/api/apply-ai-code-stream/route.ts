import { NextRequest, NextResponse } from 'next/server';
import { parseMorphEdits, applyMorphEditToFile } from '@/lib/morph-fast-apply';
// Sandbox import not needed - using global sandbox from sandbox-manager
import type { SandboxState } from '@/types/sandbox';
import type { ConversationState } from '@/types/conversation';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { SandboxFactory } from '@/lib/sandbox/factory';

declare global {
  var conversationState: ConversationState | null;
  var activeSandboxProvider: any;
  var existingFiles: Set<string>;
  var sandboxState: SandboxState;
}

interface ParsedResponse {
  explanation: string;
  template: string;
  files: Array<{ path: string; content: string }>;
  packages: string[];
  commands: string[];
  structure: string | null;
}

function parseAIResponse(response: string): ParsedResponse {
  const sections = {
    files: [] as Array<{ path: string; content: string }>,
    commands: [] as string[],
    packages: [] as string[],
    structure: null as string | null,
    explanation: '',
    template: ''
  };

  // Function to extract packages from import statements
  function extractPackagesFromCode(content: string): string[] {
    const packages: string[] = [];
    // Match ES6 imports
    const importRegex = /import\s+(?:(?:\{[^}]*\}|\*\s+as\s+\w+|\w+)(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+|\w+))*\s+from\s+)?['"]([^'"]+)['"]/g;
    let importMatch;

    while ((importMatch = importRegex.exec(content)) !== null) {
      const importPath = importMatch[1];
      // Skip relative imports and built-in React
      if (!importPath.startsWith('.') && !importPath.startsWith('/') &&
        importPath !== 'react' && importPath !== 'react-dom' &&
        !importPath.startsWith('@/')) {
        // Extract package name (handle scoped packages like @heroicons/react)
        const packageName = importPath.startsWith('@')
          ? importPath.split('/').slice(0, 2).join('/')
          : importPath.split('/')[0];

        if (!packages.includes(packageName)) {
          packages.push(packageName);

          // Log important packages for debugging
          if (packageName === 'react-router-dom' || packageName.includes('router') || packageName.includes('icon')) {
            console.log(`[apply-ai-code-stream] Detected package from imports: ${packageName}`);
          }
        }
      }
    }

    return packages;
  }

  // Parse file sections - handle duplicates and prefer complete versions
  const fileMap = new Map<string, { content: string; isComplete: boolean }>();

  // First pass: Find all file declarations
  const fileRegex = /<file path="([^"]+)">([\s\S]*?)(?:<\/file>|$)/g;
  let match;
  while ((match = fileRegex.exec(response)) !== null) {
    const filePath = match[1];
    const content = match[2].trim();
    const hasClosingTag = response.substring(match.index, match.index + match[0].length).includes('</file>');

    // Check if this file already exists in our map
    const existing = fileMap.get(filePath);

    // Decide whether to keep this version
    let shouldReplace = false;
    if (!existing) {
      shouldReplace = true; // First occurrence
    } else if (!existing.isComplete && hasClosingTag) {
      shouldReplace = true; // Replace incomplete with complete
      console.log(`[apply-ai-code-stream] Replacing incomplete ${filePath} with complete version`);
    } else if (existing.isComplete && hasClosingTag && content.length > existing.content.length) {
      shouldReplace = true; // Replace with longer complete version
      console.log(`[apply-ai-code-stream] Replacing ${filePath} with longer complete version`);
    } else if (!existing.isComplete && !hasClosingTag && content.length > existing.content.length) {
      shouldReplace = true; // Both incomplete, keep longer one
    }

    if (shouldReplace) {
      // Additional validation: reject obviously broken content
      if (content.includes('...') && !content.includes('...props') && !content.includes('...rest')) {
        console.warn(`[apply-ai-code-stream] Warning: ${filePath} contains ellipsis, may be truncated`);
        // Still use it if it's the only version we have
        if (!existing) {
          fileMap.set(filePath, { content, isComplete: hasClosingTag });
        }
      } else {
        fileMap.set(filePath, { content, isComplete: hasClosingTag });
      }
    }
  }

  // Convert map to array for sections.files
  for (const [path, { content, isComplete }] of fileMap.entries()) {
    if (!isComplete) {
      console.log(`[apply-ai-code-stream] Warning: File ${path} appears to be truncated (no closing tag)`);
    }

    sections.files.push({
      path,
      content
    });

    // Extract packages from file content
    const filePackages = extractPackagesFromCode(content);
    for (const pkg of filePackages) {
      if (!sections.packages.includes(pkg)) {
        sections.packages.push(pkg);
        console.log(`[apply-ai-code-stream] 📦 Package detected from imports: ${pkg}`);
      }
    }
  }

  // Also parse markdown code blocks with file paths
  const markdownFileRegex = /```(?:file )?path="([^"]+)"\n([\s\S]*?)```/g;
  while ((match = markdownFileRegex.exec(response)) !== null) {
    const filePath = match[1];
    const content = match[2].trim();
    sections.files.push({
      path: filePath,
      content: content
    });

    // Extract packages from file content
    const filePackages = extractPackagesFromCode(content);
    for (const pkg of filePackages) {
      if (!sections.packages.includes(pkg)) {
        sections.packages.push(pkg);
        console.log(`[apply-ai-code-stream] 📦 Package detected from imports: ${pkg}`);
      }
    }
  }

  // Parse plain text format like "Generated Files: Header.jsx, index.css"
  const generatedFilesMatch = response.match(/Generated Files?:\s*([^\n]+)/i);
  if (generatedFilesMatch) {
    // Split by comma first, then trim whitespace, to preserve filenames with dots
    const filesList = generatedFilesMatch[1]
      .split(',')
      .map(f => f.trim())
      .filter(f => f.endsWith('.jsx') || f.endsWith('.js') || f.endsWith('.tsx') || f.endsWith('.ts') || f.endsWith('.css') || f.endsWith('.json') || f.endsWith('.html'));
    console.log(`[apply-ai-code-stream] Detected generated files from plain text: ${filesList.join(', ')}`);

    // Try to extract the actual file content if it follows
    for (const fileName of filesList) {
      // Look for the file content after the file name
      const fileContentRegex = new RegExp(`${fileName}[\\s\\S]*?(?:import[\\s\\S]+?)(?=Generated Files:|Applying code|$)`, 'i');
      const fileContentMatch = response.match(fileContentRegex);
      if (fileContentMatch) {
        // Extract just the code part (starting from import statements)
        const codeMatch = fileContentMatch[0].match(/^(import[\s\S]+)$/m);
        if (codeMatch) {
          const filePath = fileName.includes('/') ? fileName : `src/components/${fileName}`;
          sections.files.push({
            path: filePath,
            content: codeMatch[1].trim()
          });
          console.log(`[apply-ai-code-stream] Extracted content for ${filePath}`);

          // Extract packages from this file
          const filePackages = extractPackagesFromCode(codeMatch[1]);
          for (const pkg of filePackages) {
            if (!sections.packages.includes(pkg)) {
              sections.packages.push(pkg);
              console.log(`[apply-ai-code-stream] Package detected from imports: ${pkg}`);
            }
          }
        }
      }
    }
  }

  // Also try to parse if the response contains raw JSX/JS code blocks
  const codeBlockRegex = /```(?:jsx?|tsx?|javascript|typescript)?\n([\s\S]*?)```/g;
  while ((match = codeBlockRegex.exec(response)) !== null) {
    const content = match[1].trim();
    // Try to detect the file name from comments or context
    const fileNameMatch = content.match(/\/\/\s*(?:File:|Component:)\s*([^\n]+)/);
    if (fileNameMatch) {
      const fileName = fileNameMatch[1].trim();
      const filePath = fileName.includes('/') ? fileName : `src/components/${fileName}`;

      // Don't add duplicate files
      if (!sections.files.some(f => f.path === filePath)) {
        sections.files.push({
          path: filePath,
          content: content
        });

        // Extract packages
        const filePackages = extractPackagesFromCode(content);
        for (const pkg of filePackages) {
          if (!sections.packages.includes(pkg)) {
            sections.packages.push(pkg);
          }
        }
      }
    }
  }

  // Parse commands
  const cmdRegex = /<command>(.*?)<\/command>/g;
  while ((match = cmdRegex.exec(response)) !== null) {
    sections.commands.push(match[1].trim());
  }

  // Parse packages - support both <package> and <packages> tags
  const pkgRegex = /<package>(.*?)<\/package>/g;
  while ((match = pkgRegex.exec(response)) !== null) {
    sections.packages.push(match[1].trim());
  }

  // Also parse <packages> tag with multiple packages
  const packagesRegex = /<packages>([\s\S]*?)<\/packages>/;
  const packagesMatch = response.match(packagesRegex);
  if (packagesMatch) {
    const packagesContent = packagesMatch[1].trim();
    // Split by newlines or commas
    const packagesList = packagesContent.split(/[\n,]+/)
      .map(pkg => pkg.trim())
      .filter(pkg => pkg.length > 0);
    sections.packages.push(...packagesList);
  }

  // Parse structure
  const structureMatch = /<structure>([\s\S]*?)<\/structure>/;
  const structResult = response.match(structureMatch);
  if (structResult) {
    sections.structure = structResult[1].trim();
  }

  // Parse explanation
  const explanationMatch = /<explanation>([\s\S]*?)<\/explanation>/;
  const explResult = response.match(explanationMatch);
  if (explResult) {
    sections.explanation = explResult[1].trim();
  }

  // Parse template
  const templateMatch = /<template>(.*?)<\/template>/;
  const templResult = response.match(templateMatch);
  if (templResult) {
    sections.template = templResult[1].trim();
  }

  return sections;
}

export async function POST(request: NextRequest) {
  try {
    const { response, isEdit = false, packages = [], sandboxId } = await request.json();
    const baseUrl = request.nextUrl.origin;

    if (!response) {
      return NextResponse.json({
        error: 'response is required'
      }, { status: 400 });
    }

    // Debug log the response
    console.log('[apply-ai-code-stream] Received response to parse:');
    console.log('[apply-ai-code-stream] Response length:', response.length);
    console.log('[apply-ai-code-stream] Response preview:', response.substring(0, 500));
    console.log('[apply-ai-code-stream] isEdit:', isEdit);
    console.log('[apply-ai-code-stream] packages:', packages);

    // Parse the AI response
    const parsed = parseAIResponse(response);
    const morphEnabled = Boolean(isEdit && process.env.MORPH_API_KEY);
    const morphEdits = morphEnabled ? parseMorphEdits(response) : [];
    console.log('[apply-ai-code-stream] Morph Fast Apply mode:', morphEnabled);
    if (morphEnabled) {
      console.log('[apply-ai-code-stream] Morph edits found:', morphEdits.length);
    }
    
    // Log what was parsed
    console.log('[apply-ai-code-stream] Parsed result:');
    console.log('[apply-ai-code-stream] Files found:', parsed.files.length);
    if (parsed.files.length > 0) {
      parsed.files.forEach(f => {
        console.log(`[apply-ai-code-stream] - ${f.path} (${f.content.length} chars)`);
      });
    }
    console.log('[apply-ai-code-stream] Packages found:', parsed.packages);

    // Initialize existingFiles if not already
    if (!global.existingFiles) {
      global.existingFiles = new Set<string>();
    }

    // Try to get provider from sandbox manager first
    let provider = sandboxId ? sandboxManager.getProvider(sandboxId) : sandboxManager.getActiveProvider();

    // Fall back to global state if not found in manager
    if (!provider) {
      provider = global.activeSandboxProvider;
    }

    // If we have a sandboxId but no provider, try to get or create one
    if (!provider && sandboxId) {
      console.log(`[apply-ai-code-stream] No provider found for sandbox ${sandboxId}, attempting to get or create...`);
      try {
        provider = await sandboxManager.getOrCreateProvider(sandboxId);
        global.activeSandboxProvider = provider;
        console.log(`[apply-ai-code-stream] Successfully got provider for sandbox ${sandboxId}`);
      } catch (providerError) {
        console.error(`[apply-ai-code-stream] Failed to get or create provider for sandbox ${sandboxId}:`, providerError);
        // ... error response handled below if provider is still null
      }
    }
    // If still no provider, we MUST create a new one automatically
    if (!provider) {
      console.log('[apply-ai-code-stream] No active sandbox provider, creating a new one automatically...');
      try {
        await sendProgress({ type: 'status', message: '🚀 No active sandbox found. Initializing new environment...' });
        provider = SandboxFactory.create();
        const sandboxInfo = await provider.createSandbox();
        await provider.setupViteApp(true); // Skip default App.jsx since we're about to apply code
        
        sandboxManager.registerSandbox(sandboxInfo.sandboxId, provider);
        global.activeSandboxProvider = provider;
        
        // Update global sandboxData for frontend
        (global as any).sandboxData = {
          sandboxId: sandboxInfo.sandboxId,
          url: sandboxInfo.url
        };
        
        await sendProgress({ 
          type: 'sandbox-updated', 
          sandboxId: sandboxInfo.sandboxId, 
          url: sandboxInfo.url 
        });
        
        console.log(`[apply-ai-code-stream] Successfully created new sandbox ${sandboxInfo.sandboxId}`);
      } catch (createError) {
        console.error('[apply-ai-code-stream] Failed to auto-create sandbox:', createError);
        return NextResponse.json({
          success: false,
          error: `No active sandbox found and failed to create a new one: ${(createError as Error).message}`,
          results: {
            filesCreated: [],
            packagesInstalled: [],
            commandsExecuted: [],
            errors: [`Auto-creation failed: ${(createError as Error).message}`]
          }
        }, { status: 500 });
      }
    }


    // Create a response stream for real-time updates
    const encoder = new TextEncoder();
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();

    // Function to send progress updates
    const sendProgress = async (data: any) => {
      const message = `data: ${JSON.stringify(data)}\n\n`;
      await writer.write(encoder.encode(message));
    };

    // Start processing in background (pass provider and request to the async function)
    (async (providerInstance, req) => {
      const results = {
        filesCreated: [] as string[],
        filesUpdated: [] as string[],
        packagesInstalled: [] as string[],
        packagesAlreadyInstalled: [] as string[],
        packagesFailed: [] as string[],
        commandsExecuted: [] as string[],
        errors: [] as string[]
      };

      try {
        await sendProgress({
          type: 'start',
          message: 'Starting code application...',
          totalSteps: 3
        });
        if (morphEnabled) {
          await sendProgress({ type: 'info', message: 'Morph Fast Apply enabled' });
          await sendProgress({ type: 'info', message: `Parsed ${morphEdits.length} Morph edits` });
          if (morphEdits.length === 0) {
            console.warn('[apply-ai-code-stream] Morph enabled but no <edit> blocks found; falling back to full-file flow');
            await sendProgress({ type: 'warning', message: 'Morph enabled but no <edit> blocks found; falling back to full-file flow' });
          }
        }
        
        // Step 1: Install packages


        const packagesArray = Array.isArray(packages) ? packages.filter(p => typeof p === 'string') : [];
        const parsedPackages = Array.isArray(parsed.packages) ? parsed.packages.filter(p => typeof p === 'string') : [];
        const uniquePackages = [...new Set([...packagesArray, ...parsedPackages])]
          .map(pkg => pkg.trim())
          .filter(pkg => pkg !== '' && pkg !== 'react' && pkg !== 'react-dom');

        if (uniquePackages.length > 0) {
          await sendProgress({
            type: 'status',
            message: `Installing ${uniquePackages.length} packages...`,
            packages: uniquePackages
          });

          try {
            const apiUrl = `${baseUrl}/api/install-packages`;

            const installResponse = await fetch(apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                packages: uniquePackages,
                sandboxId: sandboxId || providerInstance.getSandboxInfo()?.sandboxId
              })
            });

            if (installResponse.ok && installResponse.body) {
              const reader = installResponse.body.getReader();
              const decoder = new TextDecoder();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value);
                if (!chunk) continue;
                const lines = chunk.split('\n');
                for (const line of lines) {
                  if (line.startsWith('data: ')) {
                    try {
                      const data = JSON.parse(line.slice(6));
                      await sendProgress({ type: 'package-progress', ...data });
                      if (data.type === 'success' && data.installedPackages) {
                        results.packagesInstalled = data.installedPackages;
                      }
                    } catch (e) { /* parse error ignored */ }
                  }
                }
              }
            }
          } catch (error) {
            console.error('[apply-ai-code-stream] Step 1 failed:', error);
            await sendProgress({ type: 'warning', message: 'Package installation failed, continuing...' });
          }
        }

        // Step 2: Create files with recovery
        const configFiles = ['tailwind.config.js', 'vite.config.js', 'package.json', 'package-lock.json', 'tsconfig.json', 'postcss.config.js'];
        const filesArray = Array.isArray(parsed.files) ? parsed.files : [];
        
        await sendProgress({ type: 'step', step: 2, message: `Applying ${filesArray.length} files...` });

        for (let i = 0; i < filesArray.length; i++) {
          const file = filesArray[i];
          if (!file?.path) continue;

          let normalizedPath = file.path.startsWith('/') ? file.path.slice(1) : file.path;
          const fileName = normalizedPath.split('/').pop() || '';
          if (!normalizedPath.startsWith('src/') && !normalizedPath.startsWith('public/') && normalizedPath !== 'index.html' && !configFiles.includes(fileName)) {
            normalizedPath = 'src/' + normalizedPath;
          }

          try {
            await sendProgress({ type: 'file-progress', current: i + 1, total: filesArray.length, fileName: file.path, action: 'applying' });
            
            const isUpdate = (global as any).existingFiles?.has(normalizedPath);
            let fileContent = file.content;
            if (/\.(jsx|js|tsx|ts)$/.test(normalizedPath)) {
              fileContent = fileContent.replace(/import\s+['"]\.\/[^'"]+\.css['"];?\s*\n?/g, '');
            }

            try {
              await providerInstance.writeFile(normalizedPath, fileContent);
            } catch (writeErr: any) {
              if (writeErr.message.includes('SANDBOX_DEAD') || writeErr.message.includes('stopped')) {
                await sendProgress({ type: 'status', message: '🔄 Sandbox stopped. Re-initializing environment...' });
                
                const sandboxInfo = await providerInstance.createSandbox();
                await providerInstance.setupViteApp(true); // Skip default App.jsx
                
                // Update global tracking
                if ((global as any).sandboxData) {
                  (global as any).sandboxData = {
                    sandboxId: sandboxInfo.sandboxId,
                    url: sandboxInfo.url
                  };
                }
                
                // Notify frontend to update preview URL
                await sendProgress({ 
                  type: 'sandbox-updated', 
                  sandboxId: sandboxInfo.sandboxId, 
                  url: sandboxInfo.url 
                });
                
                // CRITICAL: Re-apply ALL previously successful files from cache
                if (global.sandboxState?.fileCache?.files) {
                  const cachedFiles = Object.entries(global.sandboxState.fileCache.files);
                  await sendProgress({ type: 'status', message: `Restoring ${cachedFiles.length} files to new sandbox...` });
                  
                  for (const [path, data] of cachedFiles) {
                    await providerInstance.writeFile(path, data.content);
                  }
                }
                
                // Re-apply current file
                await providerInstance.writeFile(normalizedPath, fileContent);
              } else { throw writeErr; }
            }

            if (isUpdate) results.filesUpdated.push(normalizedPath);
            else {
              results.filesCreated.push(normalizedPath);
              if ((global as any).existingFiles) (global as any).existingFiles.add(normalizedPath);
            }
            await sendProgress({ type: 'file-complete', fileName: normalizedPath, action: isUpdate ? 'updated' : 'created' });
          } catch (error) {
            console.error(`[apply-ai-code-stream] File error ${file.path}:`, error);
            results.errors.push(`Failed ${file.path}: ${(error as Error).message}`);
            await sendProgress({ type: 'file-error', fileName: file.path, error: (error as Error).message });
          }
        }

        // Step 3: Commands
        const commandsArray = Array.isArray(parsed.commands) ? parsed.commands : [];
        if (commandsArray.length > 0) {
          await sendProgress({ type: 'step', step: 3, message: `Executing ${commandsArray.length} commands...` });
          for (let i = 0; i < commandsArray.length; i++) {
            const cmd = commandsArray[i];
            try {
              await sendProgress({ type: 'command-progress', current: i + 1, total: commandsArray.length, command: cmd, action: 'executing' });
              const result = await providerInstance.runCommand(cmd);
              if (result.stdout) await sendProgress({ type: 'command-output', command: cmd, output: result.stdout, stream: 'stdout' });
              if (result.stderr) await sendProgress({ type: 'command-output', command: cmd, output: result.stderr, stream: 'stderr' });
              results.commandsExecuted.push(cmd);
              await sendProgress({ type: 'command-complete', command: cmd, exitCode: result.exitCode, success: result.exitCode === 0 });
            } catch (error) {
              results.errors.push(`Cmd failed ${cmd}: ${(error as Error).message}`);
              await sendProgress({ type: 'command-error', command: cmd, error: (error as Error).message });
            }
          }
        }

        await sendProgress({ type: 'complete', results, explanation: parsed.explanation, message: 'Code applied successfully' });

        // Update state
        if (global.conversationState && results.filesCreated.length > 0) {
          const msgs = global.conversationState.context.messages;
          if (msgs.length > 0) {
            const lastMsg = msgs[msgs.length - 1];
            if (lastMsg.role === 'user') lastMsg.metadata = { ...lastMsg.metadata, editedFiles: results.filesCreated };
          }
          if (global.conversationState.context.projectEvolution) {
            global.conversationState.context.projectEvolution.majorChanges.push({
              timestamp: Date.now(),
              description: parsed.explanation || 'Code applied',
              filesAffected: results.filesCreated
            });
          }
          global.conversationState.lastUpdated = Date.now();
        }

      } catch (error) {
        await sendProgress({ type: 'error', error: (error as Error).message });
      } finally {
        await writer.close();
      }
    })(provider, request);

    // Return the stream
    return new Response(stream.readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });

  } catch (error) {
    console.error('Apply AI code stream error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to parse AI code' },
      { status: 500 }
    );
  }
}