export interface VideoGenerationOptions {
    prompt: string;
    aspectRatio?: string;
    referenceImage?: string;
    negativePrompt?: string;
    duration?: number;
}

export interface VideoProvider {
    generateVideo(options: VideoGenerationOptions): Promise<string>;
}
