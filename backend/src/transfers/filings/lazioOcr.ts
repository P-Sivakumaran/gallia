import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/**
 * Read a scanned Lazio release. macOS only: Quick Look renders the page,
 * Tesseract (`eng`, already installed) reads it. Scheduled ingest does not
 * call this. The backfill script does.
 */
export async function ocrPdfBuffer(pdf: Buffer): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lazio-ocr-'))
  try {
    const pdfPath = join(dir, 'release.pdf')
    await writeFile(pdfPath, pdf)
    await exec('qlmanage', ['-t', '-s', '2400', '-o', dir, pdfPath], { timeout: 60_000 })
    const pngs = (await readdir(dir)).filter((name) => name.endsWith('.png')).sort()
    if (pngs.length === 0) throw new Error('qlmanage produced no page image')
    const pages: string[] = []
    for (const png of pngs) {
      const { stdout } = await exec('tesseract', [join(dir, png), 'stdout', '-l', 'eng'], {
        timeout: 120_000,
        maxBuffer: 2_000_000,
      })
      pages.push(stdout)
    }
    return pages.join('\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
