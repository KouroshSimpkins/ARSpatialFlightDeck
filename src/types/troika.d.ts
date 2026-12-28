declare module 'troika-three-text' {
  export function configureTextBuilder(config: {
    defaultFontURL?: string
    unicodeFontsURL?: string
    sdfGlyphSize?: number
    sdfExponent?: number
    textureWidth?: number
    useWorker?: boolean
  }): void
}
