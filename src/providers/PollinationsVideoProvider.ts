import { VideoProvider, VideoGenerationOptions } from './VideoProvider';
import { apiFetch } from '../config/api';

export class PollinationsVideoProvider implements VideoProvider {
    async generateVideo(options: VideoGenerationOptions): Promise<string> {
        let attempt = 0;
        const maxRetries = 2;
        const localPollinationsKey =
            typeof localStorage !== 'undefined'
                ? (localStorage.getItem('adi_pollinations_token') || '').trim()
                : '';

        while (attempt < maxRetries) {
            try {
                const headers: Record<string, string> = {
                    'Content-Type': 'application/json'
                };
                if (localPollinationsKey) {
                    headers['x-pollinations-api-key'] = localPollinationsKey;
                }

                const safeDuration = Math.min(8, Math.max(5, Number(options.duration) || 8));
                const response = await apiFetch('/api/generate-video', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        prompt: options.prompt,
                        aspectRatio: options.aspectRatio || '16:9',
                        duration: safeDuration,
                        referenceImage: options.referenceImage,
                        pollinationsApiKey: localPollinationsKey || undefined
                    })
                });

                if (!response.ok) {
                    const errorData = await response.json().catch(() => ({}));
                    const errorMsg = errorData.error || `Failed to generate video (Status: ${response.status})`;
                    
                    if (response.status === 429) {
                        throw new Error(`Rate limit exceeded: ${errorMsg}`);
                    }
                    if (response.status === 402) {
                        throw new Error(`Insufficient Pollinations AI balance. Add a funded API key in Settings → Video Generation (enter.pollinations.ai/keys).`);
                    }
                    if (response.status === 401 || response.status === 403) {
                        throw new Error(errorMsg || `Missing or invalid Pollinations API key. Add one in Settings → Video Generation (enter.pollinations.ai/keys).`);
                    }
                    if (response.status === 400) {
                        throw new Error(errorMsg);
                    }
                    if (response.status === 504 || response.status === 408) {
                        throw new Error(`Timeout error: ${errorMsg}`);
                    }
                    
                    throw new Error(errorMsg);
                }

                const contentType = (response.headers.get('content-type') || '').toLowerCase();
                if (contentType.includes('application/json')) {
                    const data = await response.json().catch(() => ({}));
                    if (data?.videoUrl) return data.videoUrl;
                    throw new Error(data?.error || 'Pollinations returned JSON instead of a video stream.');
                }

                const blob = await response.blob();
                if (!blob || blob.size === 0) {
                    throw new Error('Pollinations returned an empty video response.');
                }
                return URL.createObjectURL(blob);
            } catch (error: any) {
                const msg = error?.message || 'Pollinations video error';
                console.warn(`PollinationsVideoProvider issue on attempt ${attempt + 1}:`, msg);
                attempt++;
                
                const isFatal =
                    msg.includes('POLLINATIONS_API_KEY') ||
                    msg.includes('API key') ||
                    msg.includes('balance') ||
                    msg.includes('Missing or invalid') ||
                    msg.includes('Invalid model') ||
                    msg.includes('Bad Request');

                if (attempt >= maxRetries || isFatal) {
                    throw error;
                }
                
                await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
            }
        }
        throw new Error("Failed to generate video after multiple attempts.");
    }
}
