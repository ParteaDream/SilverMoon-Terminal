let pdfjsPromise = null

async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const [lib, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ])
      lib.GlobalWorkerOptions.workerSrc = worker.default
      return lib
    })()
  }
  return pdfjsPromise
}

export async function openPdfDocument(data) {
  const pdfjs = await getPdfjs()
  const task = pdfjs.getDocument({
    data: data instanceof Uint8Array ? data : new Uint8Array(data),
    isEvalSupported: false,
    useSystemFonts: true,
  })
  return task.promise
}

export async function renderPdfPage(pdf, pageNumber, canvas, { scale = 1.4, rotation = 0 } = {}) {
  if (!pdf || !canvas) return null
  const page = await pdf.getPage(Math.max(1, Math.min(pdf.numPages, pageNumber)))
  const viewport = page.getViewport({ scale, rotation })
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.floor(viewport.width * dpr)
  canvas.height = Math.floor(viewport.height * dpr)
  canvas.style.width = `${Math.floor(viewport.width)}px`
  canvas.style.height = `${Math.floor(viewport.height)}px`
  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  await page.render({ canvasContext: ctx, viewport }).promise
  return { width: viewport.width, height: viewport.height }
}

export async function getPdfPageText(pdf, pageNumber) {
  if (!pdf) return ''
  const page = await pdf.getPage(pageNumber)
  const content = await page.getTextContent()
  return content.items.map((item) => item.str || '').join(' ').replace(/\s+/g, ' ').trim()
}

export async function getPdfOutline(pdf) {
  if (!pdf) return []
  let outline = []
  try { outline = await pdf.getOutline() } catch (_) { return [] }
  if (!outline?.length) return []
  const flat = []
  const walk = async (items, depth) => {
    for (const item of items || []) {
      let page = 1
      try {
        const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest
        if (dest?.[0]) {
          const ref = dest[0]
          if (typeof ref === 'number') page = ref + 1
          else page = (await pdf.getPageIndex(ref)) + 1
        }
      } catch (_) {}
      flat.push({ title: String(item.title || '').trim() || `第 ${page} 页`, page, depth })
      if (item.items?.length) await walk(item.items, depth + 1)
    }
  }
  await walk(outline, 0)
  return flat
}
