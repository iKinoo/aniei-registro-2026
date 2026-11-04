export interface ImportacionBaseDatosDTO {
  readonly nombreArchivo: string;
  readonly comprimido: boolean;
  readonly tamanoComprimido: number;
  readonly tamanoDescomprimido: number;
  readonly tablasRestauradas: number;
  readonly duracionMs: number;
  readonly advertencias: readonly string[];
}
