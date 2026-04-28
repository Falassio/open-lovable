import { NextRequest, NextResponse } from 'next/server';

function getFirecrawlScrapeUrl() {
  const baseUrl = (process.env.FIRECRAWL_BASE_URL || 'https://api.firecrawl.dev').replace(/\/+$/, '');
  return baseUrl.match(/\/v\d+$/) ? `${baseUrl}/scrape` : `${baseUrl}/v1/scrape`;
}

function getScreenshotErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : 'Failed to capture screenshot';

  if (message.includes('Engines tried: []')) {
    return `${message} Your Firecrawl server is reachable, but no scraping engines are configured for screenshot capture.`;
  }

  return message;
}

function isFirecrawlEngineConfigError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  return message.includes('Engines tried: []');
}

export async function POST(req: NextRequest) {
  try {
    const { url } = await req.json();
    
    if (!url) {
      return NextResponse.json({ error: 'URL is required' }, { status: 400 });
    }

    console.log('[scrape-screenshot] Using Microlink fallback for screenshot bypass:', url);

    // Thum.io sometimes requires authorization now. switching to Microlink
    // which is more reliable for anonymous preview generation.
    const screenshotUrl = `https://api.microlink.io?url=${encodeURIComponent(url)}&screenshot=true&meta=false&embed=screenshot.url`;

    return NextResponse.json({
      success: true,
      screenshot: screenshotUrl,
      metadata: { fallbackEngine: 'microlink.io' }
    });

  } catch (error: any) {
    console.error('[scrape-screenshot] Screenshot capture error:', error);
    
    return NextResponse.json({ 
      success: false,
      error: 'Failed to capture screenshot via fallback'
    }, { status: 500 });
  }
}
