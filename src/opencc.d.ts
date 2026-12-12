declare module 'opencc-wasm/wasm' {
  export interface OpenCCModule {
    FS: {
      mkdirTree(path: string): void
      writeFile(path: string, data: Uint8Array | string): void
    }
    cwrap(name: 'opencc_create', result: 'number', args: ['string']): (path: string) => number
    cwrap(name: 'opencc_convert', result: 'string', args: ['number', 'string']): (id: number, value: string) => string
  }
  export default function create(options: { locateFile: () => string }): Promise<OpenCCModule>
}
