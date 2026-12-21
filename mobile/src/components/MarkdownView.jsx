import { useMemo, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { useData } from '../lib/DataProvider'
import { imageBase, imageUrl } from '../lib/images'
import PhotoViewer from './PhotoViewer'
import { genshinMarkupToHtml } from '../lib/gameMarkup'

marked.setOptions({ gfm: true, breaks: true })

function escapeAttribute(value) {
  return String(value).replace(/[&"<>]/g, char => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[char]))
}

function render(text, meta) {
  if (!text) return ''
  const withIllustrations = String(text).replace(/\[img:([^\]\s]+)\]/g, (_, ref) => {
    const url = imageUrl(meta, ref)
    const name = escapeAttribute(imageBase(ref))
    if (!url) {
      return `\n\n<figure class="md-figure md-figure-missing"><span>插图暂缺</span><small>${name}</small></figure>\n\n`
    }
    return `\n\n<figure class="md-figure"><img src="${url}" alt="书籍插图" loading="lazy" decoding="async" data-book-image="${name}"></figure>\n\n`
  })
  const withMarkup = genshinMarkupToHtml(withIllustrations)
  const withFootnotes = withMarkup.replace(/\^\[(\d+)\]/g, '<sup class="fn">[$1]</sup>')
  let html = marked.parse(withFootnotes)
  html = DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'rel', 'style'] })
  html = html.replace(/<img([^>]*?)src="([^"]+)"([^>]*)>/gi, (match, before, src, after) => {
    const url = imageUrl(meta, src)
    if (!url) return ''
    return `<img${before}src="${url}"${after}>`
  })
  return html
}

export default function MarkdownView({ text, content, className = '' }) {
  const source = text ?? content
  const { imageMeta } = useData()
  const [zoom, setZoom] = useState('')
  const html = useMemo(() => render(source, imageMeta), [source, imageMeta])
  if (!source) return null
  const onContentClick = event => {
    const target = event.target.closest?.('img[data-book-image]')
    if (!target) return
    setZoom(target.getAttribute('data-book-image') || '')
  }
  return (
    <>
      <div
        className={`rich-text markdown ${className}`}
        onClick={onContentClick}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <PhotoViewer open={Boolean(zoom)} name={zoom} title="书籍插图" onClose={() => setZoom('')} />
    </>
  )
}
