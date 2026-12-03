/// <reference types="vite/client" />

declare const __ADI_APP_VERSION__: string;
declare const __ADI_BUILD_TIME__: string;

interface Window {
  __ADI_BUILD_VERSION__?: string;
}
