/// <reference types="vite/client" />

declare const __ADI_APP_VERSION__: string;
declare const __ADI_FULL_VERSION__: string;
declare const __ADI_BUILD_NUMBER__: number;
declare const __ADI_RELEASE_ID__: string;
declare const __ADI_RELEASE_CHANNEL__: string;
declare const __ADI_RELEASE_DATE__: string;
declare const __ADI_BUILD_TIME__: string;

interface Window {
  __ADI_BUILD_VERSION__?: string;
  __ADI_RELEASE_ID__?: string;
}
