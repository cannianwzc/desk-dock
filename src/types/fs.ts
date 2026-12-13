export interface InspectedPath {
  name: string;
  path: string;
  isDir: boolean;
  extension: string;
  sizeBytes: number;
  modifiedMs: number;
  exists: boolean;
}
