import { VideoGenerationOptions, VideoProvider } from './VideoProvider';
import { PollinationsVideoProvider } from './PollinationsVideoProvider';
import { apiFetch } from '../config/api';

export interface MusicGenerationOptions {
    prompt: string;
    length?: string;
    genre?: string;
}

class FluxVideoProvider implements VideoProvider {
    async generateVideo(options: VideoGenerationOptions): Promise<string> {
        const safeDuration = Math.min(8, Math.max(5, Number(options.duration) || 8));
        const res = await apiFetch('/api/creative/flux3/video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                prompt: options.prompt,
                durationSeconds: safeDuration,
                aspectRatio: options.aspectRatio || '16:9',
                sourceImageUrl: options.referenceImage
            })
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || `FLUX 3 Video failed with status ${res.status}`);
        }
        const data = await res.json();
        if (!data.videoUrl) throw new Error("No video URL returned from FLUX 3 Video");
        return data.videoUrl;
    }
}

class PuterVideoProvider implements VideoProvider {
    async generateVideo(options: VideoGenerationOptions): Promise<string> {
        const safeDuration = Math.min(8, Math.max(5, Number(options.duration) || 8));
        const { puterProvider } = await import('./puterProvider');
        const res = await puterProvider.generateVideo(options.prompt, {
            duration: safeDuration,
            aspectRatio: options.aspectRatio || "16:9",
            referenceImage: options.referenceImage
        });
        return res.url;
    }
}

export class MediaGenerationManager {
    private flux = new FluxVideoProvider();
    private puter = new PuterVideoProvider();
    private pollinations = new PollinationsVideoProvider();

    async generateVideo(options: VideoGenerationOptions, videoApiModel: string): Promise<{ url: string, provider: string }> {
        const safeDuration = Math.min(8, Math.max(5, Number(options.duration) || 8));
        const normalizedOptions: VideoGenerationOptions = {
            ...options,
            duration: safeDuration
        };

        if (videoApiModel === 'flux-3-video') {
            return { url: await this.flux.generateVideo(normalizedOptions), provider: 'FLUX 3 Video' };
        } else if (videoApiModel === 'puter') {
            return { url: await this.puter.generateVideo(normalizedOptions), provider: 'Adi Flux 2.2 Video (Puter.js)' };
        } else if (videoApiModel === 'pollinations') {
            return { url: await this.pollinations.generateVideo(normalizedOptions), provider: 'Adi Nano 2.1 Flux Video (Pollinations)' };
        } else {
            // Auto Mode: Smartly order Puter -> Pollinations -> FLUX 3
            const hasPuterLocal =
                typeof window !== 'undefined' &&
                Boolean(
                    localStorage.getItem('adi_puter_token')?.trim() ||
                    (window as any).puter?.auth?.isSignedIn?.() ||
                    (window as any).puter?.authToken
                );
            const hasPollinationsLocal =
                typeof window !== 'undefined' && Boolean(localStorage.getItem('adi_pollinations_token')?.trim());

            const providers = !hasPuterLocal && hasPollinationsLocal
                ? [
                    { p: this.pollinations, name: 'Adi Nano 2.1 Flux Video (Pollinations)' },
                    { p: this.puter, name: 'Adi Flux 2.2 Video (Puter.js)' },
                    { p: this.flux, name: 'FLUX 3 Video' }
                  ]
                : [
                    { p: this.puter, name: 'Adi Flux 2.2 Video (Puter.js)' },
                    { p: this.pollinations, name: 'Adi Nano 2.1 Flux Video (Pollinations)' },
                    { p: this.flux, name: 'FLUX 3 Video' }
                  ];

            const errors: string[] = [];
            for (const { p, name } of providers) {
                try {
                    const url = await p.generateVideo(normalizedOptions);
                    return { url, provider: name };
                } catch (e: any) {
                    const msg = e?.message || 'Unavailable';
                    console.warn(`[Auto Video Mode] ${name} attempt notice:`, msg);
                    errors.push(`${name}: ${msg}`);
                }
            }
            throw new Error(errors[0] || "Video generation could not complete with available providers.");
        }
    }

    private async generatePollinationsMusic(options: MusicGenerationOptions): Promise<{ url: string; provider: string; mimeType: string }> {
        const localPollinationsKey =
            typeof localStorage !== 'undefined'
                ? (localStorage.getItem('adi_pollinations_token') || '').trim()
                : '';

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (localPollinationsKey) {
            headers['x-pollinations-api-key'] = localPollinationsKey;
        }

        const res = await apiFetch('/api/generate-music', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                prompt: options.prompt,
                length: options.length || 'short_clip',
                pollinationsApiKey: localPollinationsKey || undefined
            })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || (!data.audioUrl && !data.audioBase64)) {
            throw new Error(data.error || `Pollinations music failed (${res.status})`);
        }
        const mimeType = data.mimeType || 'audio/mpeg';
        const url = data.audioUrl || `data:${mimeType};base64,${data.audioBase64}`;
        return {
            url,
            provider: data.provider || 'Pollinations AI Music',
            mimeType
        };
    }

    private async generatePuterMusic(options: MusicGenerationOptions): Promise<{ url: string; provider: string; mimeType: string }> {
        const { puterProvider } = await import('./puterProvider');
        const res = await puterProvider.generateMusic(options.prompt, {
            length: options.length || 'short_clip',
            duration: options.length === 'full_length' ? 30 : 15,
            genre: options.genre
        });
        return {
            url: res.url,
            provider: res.provider || 'Puter.js Music (Lyria 3)',
            mimeType: res.mimeType || 'audio/mpeg'
        };
    }

    private async generateFlux3Music(options: MusicGenerationOptions): Promise<{ url: string; provider: string; mimeType: string }> {
        const res = await apiFetch('/api/creative/flux3/audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                prompt: options.prompt,
                durationSeconds: options.length === 'full_length' ? 30 : 15,
                genre: options.genre
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.audioUrl) {
            throw new Error(data.error || `FLUX 3 Audio failed (${res.status})`);
        }
        return {
            url: data.audioUrl,
            provider: 'FLUX 3 Audio',
            mimeType: data.mimeType || 'audio/mpeg'
        };
    }

    private async generateGeminiMusicFallback(options: MusicGenerationOptions): Promise<{ url: string; provider: string; mimeType: string }> {
        const musicRes = await apiFetch('/api/gemini/music', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                prompt: options.prompt,
                length: options.length || 'short_clip'
            })
        });
        const musicData = await musicRes.json().catch(() => ({}));
        if (!musicRes.ok || !musicData.audioBase64) {
            throw new Error(musicData.error || `Gemini music generation failed (${musicRes.status})`);
        }
        const mimeType = musicData.mimeType || 'audio/wav';
        return {
            url: `data:${mimeType};base64,${musicData.audioBase64}`,
            provider: 'Gemini Lyria 3',
            mimeType
        };
    }

    async generateMusic(options: MusicGenerationOptions, videoApiModel: string): Promise<{ url: string; provider: string; mimeType: string }> {
        if (videoApiModel === 'puter') {
            return await this.generatePuterMusic(options);
        } else if (videoApiModel === 'pollinations') {
            return await this.generatePollinationsMusic(options);
        } else if (videoApiModel === 'flux-3-video') {
            return await this.generateFlux3Music(options);
        } else {
            // Auto Mode: Smartly order Puter -> Pollinations -> FLUX 3 -> Gemini
            const hasPuterLocal =
                typeof window !== 'undefined' &&
                Boolean(
                    localStorage.getItem('adi_puter_token')?.trim() ||
                    (window as any).puter?.auth?.isSignedIn?.() ||
                    (window as any).puter?.authToken
                );
            const hasPollinationsLocal =
                typeof window !== 'undefined' && Boolean(localStorage.getItem('adi_pollinations_token')?.trim());

            const runners = !hasPuterLocal && hasPollinationsLocal
                ? [
                    () => this.generatePollinationsMusic(options),
                    () => this.generatePuterMusic(options),
                    () => this.generateFlux3Music(options),
                    () => this.generateGeminiMusicFallback(options)
                  ]
                : [
                    () => this.generatePuterMusic(options),
                    () => this.generatePollinationsMusic(options),
                    () => this.generateFlux3Music(options),
                    () => this.generateGeminiMusicFallback(options)
                  ];

            const errors: string[] = [];
            for (const run of runners) {
                try {
                    return await run();
                } catch (e: any) {
                    const msg = e?.message || 'Unavailable';
                    console.warn('[Auto Music Mode] attempt notice:', msg);
                    errors.push(msg);
                }
            }
            throw new Error(errors[0] || 'Music generation could not complete with available providers.');
        }
    }
}
