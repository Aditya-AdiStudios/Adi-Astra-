export type ArtifactType = 
  | 'zip' 
  | 'pdf' 
  | 'text' 
  | 'code' 
  | 'json' 
  | 'csv' 
  | 'html' 
  | 'markdown' 
  | 'xml' 
  | 'yaml' 
  | 'sql' 
  | 'svg' 
  | 'document'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'file'
  | 'other';

export type FileAgentAction =
  | 'understanding_request'
  | 'planning'
  | 'creating_structure'
  | 'creating_file'
  | 'validating'
  | 'creating_pdf'
  | 'creating_zip'
  | 'verifying_archive'
  | 'creating_artifact'
  | 'completed'
  | 'failed';

export interface FileAgentEvent {
  id: string;
  type: 'file_generation';
  action: FileAgentAction;
  status: 'queued' | 'running' | 'completed' | 'failed';
  message: string;
  metadata?: {
    filename?: string;
    path?: string;
    current?: number;
    total?: number;
    error?: string;
    size?: number;
    formattedSize?: string;
  };
  timestamp: number;
}

export interface ArtifactFile {
  path: string;
  content: string;
  size?: number;
  mimeType?: string;
}

export interface FileArtifact {
  id: string;
  name: string;
  title?: string;
  mimeType: string;
  size: number;
  formattedSize: string;
  downloadUrl?: string;
  previewUrl?: string;
  createdAt: number;
  fileType: ArtifactType;
  filesCount?: number;
  files?: ArtifactFile[];
  content?: string;
  language?: string;
  error?: string;
  isGenerating?: boolean;
}

export interface FileManifest {
  operation?: 'create_project' | 'create_file' | 'create_zip' | 'create_pdf';
  type: 'zip' | 'pdf' | 'file';
  filename: string;
  title?: string;
  projectName?: string;
  files?: Array<{ path: string; content: string }>;
  content?: string;
  mimeType?: string;
  output?: {
    format?: string;
  };
}
