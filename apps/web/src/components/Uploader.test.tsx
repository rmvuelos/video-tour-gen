import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../lib/api'
import { PutUploadError } from '../lib/put-upload'

const api = vi.hoisted(() => ({
  listFiles: vi.fn(),
  registerFiles: vi.fn(),
  deleteFile: vi.fn(),
  putUpload: vi.fn(),
  submitProject: vi.fn(),
}))
vi.mock('../lib/uploads', () => ({
  listFiles: api.listFiles,
  registerFiles: api.registerFiles,
  deleteFile: api.deleteFile,
  submitProject: api.submitProject,
}))
vi.mock('../lib/put-upload', async (orig) => ({
  ...(await orig<typeof import('../lib/put-upload')>()),
  putUpload: api.putUpload,
}))

const heic = vi.hoisted(() => ({ convert: vi.fn() }))
vi.mock('../lib/heic', async (orig) => ({
  ...(await orig<typeof import('../lib/heic')>()),
  convertHeicToJpeg: heic.convert,
}))

const pdfPages = vi.hoisted(() => ({ count: 3, error: null as null | 'password' }))
vi.mock('../lib/pdf-document', () => ({
  PdfOpenError: class extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  },
  openPdf: async () => {
    if (pdfPages.error) {
      const { PdfOpenError } = await import('../lib/pdf-document')
      throw new PdfOpenError(pdfPages.error)
    }
    return {
      numPages: pdfPages.count,
      render: () => Promise.resolve(),
      destroy: () => Promise.resolve(),
    }
  },
}))

import { Uploader } from './Uploader'

const serverFile = (id: string, over: object = {}) => ({
  id,
  kind: 'photo',
  filename: `${id}.jpg`,
  size: 1,
  mime: 'image/jpeg',
  status: 'pending',
  error_code: null,
  page_index: null,
  ...over,
})
const photos = (n: number) => Array.from({ length: n }, (_, i) => serverFile(`p${i + 1}`))
const jpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })

async function setup(files: object[] = []) {
  api.listFiles.mockResolvedValue({ files })
  const view = render(
    <Uploader
      projectId="p1"
      projectName="Arles bedroom"
      onSubmitted={vi.fn()}
      onNotEditable={vi.fn()}
    />,
  )
  await screen.findByRole('heading', { name: 'Photos' })
  const [planInput, photoInput] =
    view.container.querySelectorAll<HTMLInputElement>('input[type=file]')
  return {
    user: userEvent.setup({ applyAccept: false }),
    planInput: planInput!,
    photoInput: photoInput!,
  }
}

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset())
  heic.convert.mockReset()
  api.deleteFile.mockResolvedValue(undefined)
  api.putUpload.mockResolvedValue(undefined)
  pdfPages.count = 3
  pdfPages.error = null
  api.registerFiles.mockImplementation(async (_p: string, files: { kind: string }[]) => ({
    files: files.map((f, i) => ({
      file_id: `n${i}`,
      kind: f.kind,
      mime: 'image/jpeg',
      upload_url: 'https://s/x',
      headers: {},
    })),
  }))
})

describe('Uploader', () => {
  it('shows formats and limits as text before dropping', async () => {
    await setup()
    expect(screen.getByText(/PDF, PNG or JPG\. One file, up to 20 MB/)).toBeInTheDocument()
    expect(
      screen.getByText(/JPG, PNG, WebP or HEIC\. 3 to 10 photos, up to 12 MB each/),
    ).toBeInTheDocument()
  })

  it('shows the server thumbnail on cards without a local file, and re-signs a dead one', async () => {
    api.listFiles.mockResolvedValue({
      files: [
        serverFile('p1', { thumb_url: 'https://s/old.jpg' }),
        serverFile('p2', { thumb_url: null }),
      ],
    })
    const { container } = render(
      <Uploader
        projectId="p1"
        projectName="Arles bedroom"
        onSubmitted={vi.fn()}
        onNotEditable={vi.fn()}
      />,
    )
    await screen.findByRole('heading', { name: 'Photos' })
    const imgs = () => [...container.querySelectorAll<HTMLImageElement>('img[src^="https:"]')]
    expect(imgs().map((i) => i.getAttribute('src'))).toEqual(['https://s/old.jpg'])
    api.listFiles.mockResolvedValue({
      files: [serverFile('p1', { thumb_url: 'https://s/fresh.jpg' }), serverFile('p2')],
    })
    fireEvent.error(imgs()[0]!)
    await waitFor(() =>
      expect(imgs().map((i) => i.getAttribute('src'))).toEqual(['https://s/fresh.jpg']),
    )
    expect(api.listFiles).toHaveBeenCalledTimes(2)
  })

  it('says how to continue, from what is already there', async () => {
    await setup(photos(2))
    expect(screen.getByText('Add the floor plan.')).toBeInTheDocument()
  })

  it('offers a retry when the file list does not load', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('x'))
    render(
      <Uploader
        projectId="p1"
        projectName="Arles bedroom"
        onSubmitted={vi.fn()}
        onNotEditable={vi.fn()}
      />,
    )
    api.listFiles.mockResolvedValue({ files: [] })
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeInTheDocument()
  })

  it('converts a HEIC photo and uploads it as a JPG', async () => {
    heic.convert.mockResolvedValue(new File(['j'], 'hall.jpg', { type: 'image/jpeg' }))
    const { user, photoInput } = await setup()
    await user.upload(photoInput, new File(['x'], 'hall.heic', { type: 'image/heic' }))
    await waitFor(() => expect(api.registerFiles).toHaveBeenCalledOnce())
    expect(api.registerFiles.mock.calls[0]![1]).toMatchObject([
      { kind: 'photo', filename: 'hall.jpg', mime: 'image/jpeg' },
    ])
  })

  it('accepts a HEIC photo that arrives without a MIME type, by extension', async () => {
    heic.convert.mockResolvedValue(new File(['j'], 'IMG_1.jpg', { type: 'image/jpeg' }))
    const { user, photoInput } = await setup()
    await user.upload(photoInput, new File(['x'], 'IMG_1.HEIC', { type: '' }))
    await waitFor(() => expect(api.registerFiles).toHaveBeenCalledOnce())
  })

  it('tells how to get a JPG when the browser cannot decode the HEIC photo', async () => {
    heic.convert.mockRejectedValue(new Error('no decoder'))
    const { user, photoInput } = await setup()
    await user.upload(photoInput, new File(['x'], 'hall.heic', { type: 'image/heic' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'hall.heic could not be converted: this browser cannot open HEIC photos. Open it in Photos and export it as JPG, or upload it from Safari.',
    )
    expect(api.registerFiles).not.toHaveBeenCalled()
  })

  it('still sends the PNG next to a HEIC photo that cannot be decoded', async () => {
    heic.convert.mockRejectedValue(new Error('no decoder'))
    const { user, photoInput } = await setup()
    await user.upload(photoInput, [
      new File(['x'], 'hall.heic', { type: 'image/heic' }),
      new File(['y'], 'kitchen.png', { type: 'image/png' }),
    ])
    await waitFor(() => expect(api.registerFiles).toHaveBeenCalledOnce())
    expect(api.registerFiles.mock.calls[0]![1]).toMatchObject([{ filename: 'kitchen.png' }])
    expect(await screen.findByRole('alert')).toHaveTextContent('hall.heic could not be converted')
  })

  it('still asks to export a HEIC plan as JPG', async () => {
    const { user, planInput } = await setup()
    await user.upload(planInput, new File(['x'], 'plan.heic', { type: 'image/heic' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'plan.heic is a HEIC photo. Export it as JPG and try again.',
    )
    expect(api.registerFiles).not.toHaveBeenCalled()
  })

  it('counts the files already in the project as used slots', async () => {
    const { photoInput } = await setup(photos(9))
    fireEvent.change(photoInput, { target: { files: [jpg('a.jpg'), jpg('b.jpg')] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many files: only 1 more photo fits.',
    )
    // The one that fits is still sent; the extra one is not.
    await waitFor(() => expect(api.registerFiles).toHaveBeenCalledOnce())
    expect(api.registerFiles.mock.calls[0]![1]).toHaveLength(1)
  })

  it('keeps a full dropzone focusable and says why in text', async () => {
    await setup(photos(10))
    const button = screen.getByRole('button', { name: 'Choose photos' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(/You already have 10 photos\. Remove one/)
    expect(screen.getByText('You already have 10 photos. Remove one to add another.')).toBeVisible()
  })

  it('keeps one status region from the start: loading, then the announcements', async () => {
    api.listFiles.mockReturnValue(new Promise(() => undefined))
    const first = render(
      <Uploader
        projectId="p1"
        projectName="Arles bedroom"
        onSubmitted={vi.fn()}
        onNotEditable={vi.fn()}
      />,
    )
    const status = screen.getByRole('status', { name: 'Upload status' })
    expect(status).toHaveTextContent('Loading files…')
    first.unmount()
    api.listFiles.mockResolvedValue({ files: [] })
    render(
      <Uploader
        projectId="p1"
        projectName="Arles bedroom"
        onSubmitted={vi.fn()}
        onNotEditable={vi.fn()}
      />,
    )
    const same = screen.getByRole('status', { name: 'Upload status' })
    await screen.findByRole('heading', { name: 'Photos' })
    expect(screen.getByRole('status', { name: 'Upload status' })).toBe(same)
    expect(same).toHaveTextContent('')
  })

  it('shows a file list only when it has files, with list semantics kept', async () => {
    await setup([serverFile('a')])
    expect(screen.queryByRole('list', { name: 'Floor plan files' })).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Photo files' })).toHaveAttribute('role', 'list')
  })

  it('does not repeat the file name in the error of an invalid file', async () => {
    await setup([serverFile('b', { status: 'invalid', error_code: 'corrupt_file' })])
    expect(document.body).not.toHaveTextContent(/b\.jpg:\s*b\.jpg/)
    expect(screen.getByText(/The file is damaged or unreadable/)).toBeInTheDocument()
  })

  it('uploads dropped files and announces it in the upload status region', async () => {
    const { user, photoInput } = await setup()
    await user.upload(photoInput, jpg('hall.jpg'))
    const status = await screen.findByRole('status', { name: 'Upload status' })
    await waitFor(() => expect(status).toHaveTextContent('1 photo uploaded'))
    expect(screen.getByText(/Uploaded/)).toBeInTheDocument()
  })

  it('retries a failed upload from its card', async () => {
    api.putUpload.mockRejectedValueOnce(new PutUploadError('network_error', 'x'))
    const { user, photoInput } = await setup()
    await user.upload(photoInput, jpg('hall.jpg'))
    await user.click(await screen.findByRole('button', { name: 'Retry hall.jpg' }))
    await waitFor(() => expect(screen.getByText(/Uploaded/)).toBeInTheDocument())
    expect(api.putUpload).toHaveBeenCalledTimes(2)
  })

  it('announces a removal and moves focus to the next card', async () => {
    const { user } = await setup(photos(3))
    await user.click(screen.getByRole('button', { name: 'Remove p1.jpg' }))
    expect(screen.getByRole('status', { name: 'Upload status' })).toHaveTextContent(
      'p1.jpg removed',
    )
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove p2.jpg' })).toHaveFocus())
  })

  it('moves focus to the previous card when the last one is removed', async () => {
    const { user } = await setup(photos(2))
    await user.click(screen.getByRole('button', { name: 'Remove p2.jpg' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove p1.jpg' })).toHaveFocus())
  })

  it('moves focus to the dropzone button when the list becomes empty', async () => {
    const { user } = await setup([serverFile('pl', { kind: 'plan', filename: 'plan.pdf' })])
    const list = screen.getByRole('list', { name: 'Floor plan files' })
    await user.click(within(list).getByRole('button', { name: 'Remove plan.pdf' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose plan' })).toHaveFocus())
  })
})

const ready = () => [
  serverFile('pl', { kind: 'plan', filename: 'plan.pdf', mime: 'application/pdf' }),
  ...photos(3),
]
const job = { id: 'j1', project_id: 'p1', status: 'queued', created_at: '' }
const sendButton = () => screen.getByRole('button', { name: 'Check my files' })
const detailsToggle = () => screen.getByRole('button', { name: 'Add description' })

async function setupReady(
  props: { initial?: object; onSubmitted?: () => void; onNotEditable?: () => void } = {},
) {
  api.listFiles.mockResolvedValue({ files: ready() })
  const onSubmitted = props.onSubmitted ?? vi.fn()
  const onNotEditable = props.onNotEditable ?? vi.fn()
  render(
    <Uploader
      projectId="p1"
      projectName="Arles bedroom"
      onSubmitted={onSubmitted}
      onNotEditable={onNotEditable}
      {...props}
    />,
  )
  await screen.findByRole('heading', { name: 'Photos' })
  return { user: userEvent.setup({ applyAccept: false }), onSubmitted, onNotEditable }
}

describe('Uploader details and submit', () => {
  it('prefills the area and description of the project, with a counter', async () => {
    await setupReady({ initial: { area_m2: 85.5, description: 'Sunny flat' } })
    expect(screen.getByLabelText('Area (m²)')).toHaveValue('85.5')
    expect(screen.getByLabelText('Description')).toHaveValue('Sunny flat')
    expect(screen.getByText('10 / 2,000')).toBeInTheDocument()
  })

  it('offers usable or built area, usable by default, and prefills the saved one', async () => {
    const { user } = await setupReady()
    await user.click(detailsToggle())
    const group = screen.getByRole('group', { name: 'Area type' })
    expect(within(group).getByRole('radio', { name: 'Usable area' })).toBeChecked()
    expect(within(group).getByRole('radio', { name: 'Built area' })).not.toBeChecked()
  })

  it('explains the difference and that the type needs an area', async () => {
    const { user } = await setupReady()
    await user.click(detailsToggle())
    const group = screen.getByRole('group', { name: 'Area type' })
    expect(group).toHaveAccessibleDescription(/walls/)
    expect(group).toHaveAccessibleDescription(/Only used when you enter an area/)
  })

  it.each([null, 'gross', undefined])(
    'falls back to usable area for a saved kind of %s',
    async (kind) => {
      await setupReady({ initial: { area_m2: 90, area_kind: kind as never, description: null } })
      expect(screen.getByRole('radio', { name: 'Usable area' })).toBeChecked()
    },
  )

  it('sends a null kind when the area is emptied after choosing built', async () => {
    api.submitProject.mockResolvedValue(job)
    const { user } = await setupReady({
      initial: { area_m2: 90, area_kind: 'built', description: null },
    })
    await user.clear(screen.getByLabelText('Area (m²)'))
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(api.submitProject.mock.calls[0]![1]).toMatchObject({ area_m2: null, area_kind: null })
  })

  it('prefills built area when the project saved it', async () => {
    await setupReady({ initial: { area_m2: 90, area_kind: 'built', description: null } })
    expect(screen.getByRole('radio', { name: 'Built area' })).toBeChecked()
  })

  it('sends the chosen area type with the area', async () => {
    api.submitProject.mockResolvedValue(job)
    const { user } = await setupReady()
    await user.click(detailsToggle())
    await user.type(screen.getByLabelText('Area (m²)'), '70')
    await user.click(screen.getByRole('radio', { name: 'Built area' }))
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(api.submitProject.mock.calls[0]![1]).toMatchObject({ area_m2: 70, area_kind: 'built' })
  })

  it('blocks with aria-disabled and a hint, and a click does nothing', async () => {
    const { user } = await setup(photos(2))
    const button = sendButton()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toBeDisabled()
    expect(button).toHaveAccessibleDescription('Add the floor plan.')
    await user.click(button)
    expect(api.submitProject).not.toHaveBeenCalled()
  })

  it('is enabled once the files are ready', async () => {
    await setupReady()
    expect(sendButton()).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('sends page 0, the area and the description once, even on a double click', async () => {
    api.submitProject.mockResolvedValue(job)
    const { user, onSubmitted } = await setupReady()
    await user.click(detailsToggle())
    await user.type(screen.getByLabelText('Area (m²)'), '85,5')
    await user.type(screen.getByLabelText('Description'), 'Sunny')
    await user.dblClick(sendButton())
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith(job))
    expect(api.submitProject).toHaveBeenCalledTimes(1)
    expect(api.submitProject).toHaveBeenCalledWith(
      'p1',
      { plan_page_index: 0, area_m2: 85.5, area_kind: 'useful', description: 'Sunny' },
      expect.any(AbortSignal),
    )
  })

  it('sends null for an empty area and description', async () => {
    api.submitProject.mockResolvedValue(job)
    const { user } = await setupReady()
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(api.submitProject.mock.calls[0]![1]).toEqual({
      plan_page_index: 0,
      area_m2: null,
      area_kind: null,
      description: null,
    })
  })

  it('shows an inline area error, focuses the field and does not send', async () => {
    const { user } = await setupReady()
    await user.click(detailsToggle())
    const area = screen.getByLabelText('Area (m²)')
    await user.type(area, '-4')
    await user.click(sendButton())
    expect(area).toHaveFocus()
    expect(area).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/Enter a number above 0/)).toBeInTheDocument()
    expect(api.submitProject).not.toHaveBeenCalled()
    await user.clear(area)
    await user.type(area, '40')
    expect(screen.queryByText(/Enter a number above 0/)).not.toBeInTheDocument()
  })

  const status = () => screen.getByRole('status', { name: 'Upload status' })

  it('marks the files of a 422 as invalid and focuses the first one in screen order', async () => {
    // Photos are named p3 first, and p2 is first on screen among them.
    api.submitProject.mockRejectedValue(
      new ApiRequestError(422, 'invalid_files', 'x', [
        { code: 'size_mismatch', message: 'm', file_id: 'p3' },
        { code: 'missing_object', message: 'm', file_id: 'p2' },
      ]),
    )
    const { user } = await setupReady()
    await user.click(sendButton())
    const list = await screen.findByRole('list', { name: 'Photo files' })
    expect(
      within(list).getByText('The upload did not finish. Upload the file again.'),
    ).toBeVisible()
    expect(within(list).getByText(/does not match the chosen one/)).toBeVisible()
    expect(screen.getByText('2 files need fixing')).toBeInTheDocument()
    // The count is a quiet banner: the live region does not repeat it.
    expect(status()).not.toHaveTextContent('need fixing')
    // Focus lands on the error text of the first card, never on Remove (Enter would delete).
    await waitFor(() => {
      const active = document.activeElement as HTMLElement
      expect(active.closest('[data-file-id]')).toHaveAttribute('data-file-id', 'p2')
      expect(active.tagName).not.toBe('BUTTON')
      expect(active).toHaveTextContent('The upload did not finish')
    })
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('falls back to an alert and a reload when no refused file is on screen', async () => {
    api.submitProject.mockRejectedValue(
      new ApiRequestError(422, 'invalid_files', 'x', [
        { code: 'missing_object', message: 'm', file_id: 'ghost' },
      ]),
    )
    const { user } = await setupReady()
    await user.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Some files are not valid. Fix them and try again.',
    )
    await waitFor(() => expect(api.listFiles).toHaveBeenCalledTimes(2))
  })

  it('shows the 409 files_changed error, reloads the files and keeps the details', async () => {
    api.submitProject.mockRejectedValue(new ApiRequestError(409, 'files_changed', 'raw'))
    const { user } = await setupReady()
    await user.click(detailsToggle())
    await user.type(screen.getByLabelText('Description'), 'Keep me')
    await user.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The files changed while sending. Review them and try again.',
    )
    await waitFor(() => expect(api.listFiles).toHaveBeenCalledTimes(2))
    expect(await screen.findByLabelText('Description')).toHaveValue('Keep me')
  })

  it('asks the page to read the project again on 409 project_not_editable', async () => {
    api.submitProject.mockRejectedValue(new ApiRequestError(409, 'project_not_editable', 'raw'))
    const { user, onNotEditable } = await setupReady()
    await user.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('already sent')
    expect(onNotEditable).toHaveBeenCalledTimes(1)
  })

  it('shows the 503 enqueue_failed error and keeps the form', async () => {
    api.submitProject.mockRejectedValue(new ApiRequestError(503, 'enqueue_failed', 'raw'))
    const { user, onSubmitted } = await setupReady()
    await user.click(detailsToggle())
    await user.type(screen.getByLabelText('Description'), 'Keep me')
    await user.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not start processing. Try again in a moment.',
    )
    expect(screen.getByLabelText('Description')).toHaveValue('Keep me')
    expect(onSubmitted).not.toHaveBeenCalled()
    expect(sendButton()).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('announces why a blocked press did nothing', async () => {
    const { user } = await setup(photos(2))
    await user.click(sendButton())
    expect(status()).toHaveTextContent('Add the floor plan.')
    expect(api.submitProject).not.toHaveBeenCalled()
  })

  it('announces that it is sending', async () => {
    api.submitProject.mockReturnValue(new Promise(() => undefined))
    const { user } = await setupReady()
    await user.click(sendButton())
    expect(status()).toHaveTextContent('Sending your files…')
  })

  it('summarises the files that need fixing when a project comes back from the ingest', async () => {
    api.listFiles.mockResolvedValue({
      files: [
        ...ready().slice(0, 3),
        serverFile('p3', { status: 'invalid', error_code: 'corrupt_file' }),
      ],
    })
    render(
      <Uploader
        projectId="p1"
        projectName="Arles bedroom"
        onSubmitted={vi.fn()}
        onNotEditable={vi.fn()}
      />,
    )
    expect(await screen.findByText('1 file needs fixing')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('The file is damaged or unreadable. Choose another one.')).toBeVisible()
    // The first invalid card takes the focus on its message, not on Remove.
    await waitFor(() => {
      const active = document.activeElement as HTMLElement
      expect(active.closest('[data-file-id]')).toHaveAttribute('data-file-id', 'p3')
      expect(active.tagName).not.toBe('BUTTON')
    })
  })
})

describe('Uploader layout', () => {
  it('collapses the optional details behind a button wired with aria-expanded and aria-controls', async () => {
    const { user } = await setupReady()
    const toggle = detailsToggle()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
    expect(panel).toBeInTheDocument()
    expect(screen.getByLabelText('Area (m²)')).not.toBeVisible()
    expect(screen.getByRole('heading', { name: 'Add optional project details' })).toBeVisible()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Area (m²)')).toBeVisible()

    await user.type(screen.getByLabelText('Description'), 'Keep me')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByLabelText('Description')).not.toBeVisible()
    await user.click(toggle)
    expect(screen.getByLabelText('Description')).toHaveValue('Keep me')
  })

  it('starts expanded when the project already has details', async () => {
    await setupReady({ initial: { area_m2: 40, description: null } })
    expect(detailsToggle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Area (m²)')).toBeVisible()
  })

  it('expands the details to show an area error the send attempt found', async () => {
    const { user } = await setupReady()
    await user.click(detailsToggle())
    const area = screen.getByLabelText('Area (m²)')
    await user.type(area, '-4')
    await user.click(detailsToggle())
    expect(area).not.toBeVisible()
    await user.click(sendButton())
    expect(detailsToggle()).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(area).toHaveFocus())
    expect(area).toBeVisible()
    expect(screen.getByText(/Enter a number above 0/)).toBeVisible()
    expect(api.submitProject).not.toHaveBeenCalled()
  })

  it('counts the required sources that are in', async () => {
    const { user, planInput, photoInput } = await setup()
    expect(screen.getByText('0 of 2 required sources')).toBeInTheDocument()
    await user.upload(planInput, new File(['x'], 'plan.png', { type: 'image/png' }))
    expect(await screen.findByText('1 of 2 required sources')).toBeInTheDocument()
    await user.upload(photoInput, [jpg('a.jpg'), jpg('b.jpg'), jpg('c.jpg')])
    expect(await screen.findByText('2 of 2 required sources')).toBeInTheDocument()
  })

  it('shows the project name and the real counts in the overview', async () => {
    await setupReady()
    const card = screen.getByRole('complementary', { name: 'Project overview' })
    expect(within(card).getByText('Arles bedroom')).toBeInTheDocument()
    expect(within(card).getByText('3 of 10')).toBeInTheDocument()
  })

  it('puts the secure uploads note and the send button in the bottom bar', async () => {
    await setupReady()
    expect(screen.getByText(/Secure uploads/)).toHaveTextContent(
      'Secure uploads · PDF, PNG, JPG and WebP accepted',
    )
    const bar = screen.getByText(/Secure uploads/).parentElement!
    expect(bar).toContainElement(sendButton())
    expect(bar).toContainElement(screen.getByText('All files are uploaded.'))
    expect(bar).not.toContainElement(detailsToggle())
  })
})

describe('Uploader PDF plan page', () => {
  const pdf = () => new File(['%PDF'], 'plan.pdf', { type: 'application/pdf' })
  const png = () => new File(['x'], 'plan.png', { type: 'image/png' })
  const sentIndex = () => api.submitProject.mock.calls[0]![1].plan_page_index as number

  async function addPlan(file: File) {
    const { user, planInput } = await setup(photos(3))
    await user.upload(planInput, file)
    await waitFor(() => expect(screen.getAllByText(/Uploaded/)).toHaveLength(4))
    return user
  }

  it('sends the page chosen from the local PDF', async () => {
    api.submitProject.mockResolvedValue(job)
    const user = await addPlan(pdf())
    expect(screen.getByRole('radio', { name: 'Page 1' })).toBeChecked()
    await user.click(await screen.findByRole('radio', { name: 'Page 2' }))
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(1)
  })

  it('shows no picker for a one-page PDF and sends page 0', async () => {
    pdfPages.count = 1
    api.submitProject.mockResolvedValue(job)
    const user = await addPlan(pdf())
    await waitFor(() =>
      expect(screen.queryByText('Reading the PDF pages…')).not.toBeInTheDocument(),
    )
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(0)
  })

  it('shows no picker for an image plan', async () => {
    api.submitProject.mockResolvedValue(job)
    const user = await addPlan(png())
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(0)
  })

  it('starts again from page 1 when the plan is replaced', async () => {
    const user = await addPlan(pdf())
    await user.click(await screen.findByRole('radio', { name: 'Page 3' }))
    const list = screen.getByRole('list', { name: 'Floor plan files' })
    await user.click(within(list).getByRole('button', { name: 'Remove plan.pdf' }))
    await waitFor(() => expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument())
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, pdf())
    expect(await screen.findByRole('radio', { name: 'Page 1' })).toBeChecked()
  })

  it('keeps the chosen page when a retry registers the same file again', async () => {
    api.submitProject.mockResolvedValue(job)
    let n = 0
    api.registerFiles.mockImplementation(async (_p: string, files: { kind: string }[]) => ({
      files: files.map((f) => ({
        file_id: `r${n++}`,
        kind: f.kind,
        mime: 'application/pdf',
        upload_url: 'https://s/x',
        headers: {},
      })),
    }))
    const { user, planInput } = await setup(photos(3))
    // The URL is refused twice (expired): the retry then deletes the row and registers again.
    const expired = new PutUploadError('http_error', 'x', 403)
    api.putUpload.mockRejectedValueOnce(expired).mockRejectedValueOnce(expired)
    await user.upload(planInput, pdf())
    await user.click(await screen.findByRole('radio', { name: 'Page 2' }))
    await user.click(await screen.findByRole('button', { name: 'Retry plan.pdf' }))
    await waitFor(() => expect(screen.getAllByText(/Uploaded/)).toHaveLength(4))
    expect(api.deleteFile).toHaveBeenCalled() // the row was replaced: a new id, the same File
    expect(screen.getByRole('radio', { name: 'Page 2' })).toBeChecked()
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(1)
  })

  it('warns about a password-protected PDF and sends page 0', async () => {
    pdfPages.error = 'password'
    api.submitProject.mockResolvedValue(job)
    const user = await addPlan(pdf())
    const status = screen.getByRole('status', { name: 'Upload status' })
    await waitFor(() => expect(status).toHaveTextContent(/password protected/))
    expect(
      screen.getAllByText(/password protected, so its pages cannot be previewed/).length,
    ).toBeGreaterThan(0)
    await user.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(0)
  })

  it('ignores a saved page that is not an index', async () => {
    api.submitProject.mockResolvedValue(job)
    api.listFiles.mockResolvedValue({
      files: [
        serverFile('pl', {
          kind: 'plan',
          filename: 'plan.pdf',
          mime: 'application/pdf',
          page_index: -4,
        }),
        ...photos(3),
      ],
    })
    render(
      <Uploader projectId="p1" projectName="A" onSubmitted={vi.fn()} onNotEditable={vi.fn()} />,
    )
    await screen.findByRole('heading', { name: 'Photos' })
    await userEvent.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(0)
  })

  it('says only which page is used when it is page 1', async () => {
    api.listFiles.mockResolvedValue({
      files: [
        serverFile('pl', { kind: 'plan', filename: 'plan.pdf', mime: 'application/pdf' }),
        ...photos(3),
      ],
    })
    render(
      <Uploader projectId="p1" projectName="A" onSubmitted={vi.fn()} onNotEditable={vi.fn()} />,
    )
    await screen.findByRole('heading', { name: 'Photos' })
    expect(screen.getByText('Page 1 is used as the plan.')).toBeVisible()
    expect(screen.queryByText(/remove the plan/)).not.toBeInTheDocument()
  })

  it('keeps the saved page of a plan from an earlier session, with a note and no picker', async () => {
    api.submitProject.mockResolvedValue(job)
    api.listFiles.mockResolvedValue({
      files: [
        serverFile('pl', {
          kind: 'plan',
          filename: 'plan.pdf',
          mime: 'application/pdf',
          page_index: 2,
        }),
        ...photos(3),
      ],
    })
    render(
      <Uploader projectId="p1" projectName="A" onSubmitted={vi.fn()} onNotEditable={vi.fn()} />,
    )
    await screen.findByRole('heading', { name: 'Photos' })
    expect(screen.getByText(/Page 3 is used as the plan\. To use another page/)).toBeVisible()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    await userEvent.click(sendButton())
    await waitFor(() => expect(api.submitProject).toHaveBeenCalled())
    expect(sentIndex()).toBe(2)
  })
})

describe('Uploader replace', () => {
  const picker = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[data-replace]')!
  const bad = serverFile('bad', { status: 'invalid', error_code: 'corrupt_file' })
  const card = (id: string) =>
    document.querySelector<HTMLElement>(`[data-file-id="${id}"]`) as HTMLElement
  const status = () => screen.getByRole('status', { name: 'Upload status' })
  async function setupInvalid(files: object[] = [bad, serverFile('p2'), serverFile('p3')]) {
    api.listFiles.mockResolvedValue({ files })
    const view = render(
      <Uploader
        projectId="p1"
        projectName="Arles bedroom"
        onSubmitted={vi.fn()}
        onNotEditable={vi.fn()}
      />,
    )
    await screen.findByRole('heading', { name: 'Photos' })
    return { ...view, user: userEvent.setup({ applyAccept: false }) }
  }
  const replaceButton = (name = 'bad.jpg') =>
    screen.getByRole('button', { name: `Replace ${name}` })

  it('offers Replace only on invalid files, named after the file', async () => {
    await setupInvalid()
    expect(replaceButton()).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Replace / })).toHaveLength(1)
  })

  it('opens a picker for the same type of file', async () => {
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    expect(picker(container).accept).toBe(
      'image/jpeg,image/png,image/webp,image/heic,.heic,image/heif,.heif',
    )
  })

  it('counts every photo of the list, not just the last drop, in the upload status', async () => {
    const { user, photoInput } = await setup()
    const status = await screen.findByRole('status', { name: 'Upload status' })
    await user.upload(photoInput, jpg('a.jpg'))
    await waitFor(() => expect(status).toHaveTextContent('1 photo uploaded'))
    await user.upload(photoInput, [jpg('b.jpg'), jpg('c.jpg')])
    await waitFor(() => expect(status).toHaveTextContent('3 photos uploaded'))
    expect(screen.getAllByRole('listitem', { name: /\.jpg$/ })).toHaveLength(3)
  })

  it('removes the invalid file, adds the new one and focuses its card, not Remove', async () => {
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    await waitFor(() => expect(api.deleteFile).toHaveBeenCalledWith('p1', 'bad', expect.anything()))
    expect(api.registerFiles).toHaveBeenCalledWith(
      'p1',
      [expect.objectContaining({ kind: 'photo', filename: 'good.jpg' })],
      expect.anything(),
    )
    const added = await screen.findByRole('listitem', { name: 'good.jpg' })
    await waitFor(() => expect(added).toHaveFocus())
    expect(screen.queryByText('bad.jpg')).not.toBeInTheDocument()
    expect(status()).toHaveTextContent('3 photos uploaded')
  })

  it('does not count twice against the photo slots', async () => {
    const full = [bad, ...Array.from({ length: 9 }, (_, i) => serverFile(`q${i}`))]
    const { container, user } = await setupInvalid(full)
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    await screen.findByRole('button', { name: 'Remove good.jpg' })
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(10)
  })

  it('does not register before a slow delete ends, with ten photos', async () => {
    const full = [bad, ...Array.from({ length: 9 }, (_, i) => serverFile(`q${i}`))]
    let release: () => void = () => undefined
    api.deleteFile.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    const { container, user } = await setupInvalid(full)
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    expect(api.registerFiles).not.toHaveBeenCalled()
    release()
    await screen.findByRole('button', { name: 'Remove good.jpg' })
    expect(api.registerFiles).toHaveBeenCalledTimes(1)
  })

  it('changes nothing when the picker is cancelled, and ignores a late file', async () => {
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    fireEvent(picker(container), new Event('cancel'))
    await user.upload(picker(container), jpg('late.jpg'))
    expect(api.deleteFile).not.toHaveBeenCalled()
    expect(api.registerFiles).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Remove bad.jpg' })).toBeInTheDocument()
  })

  it('shows why a wrong type was refused on the card itself, and announces it', async () => {
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.upload(picker(container), new File(['x'], 'doc.pdf', { type: 'application/pdf' }))
    const message = 'doc.pdf is not a supported file type. Use JPG, PNG, WebP or HEIC.'
    expect(status()).toHaveTextContent(message)
    const text = within(card('bad')).getByText(new RegExp(message))
    expect(text.closest('[data-file-error]')).not.toBeNull()
    expect(replaceButton()).toHaveAccessibleDescription(new RegExp(message))
    expect(api.deleteFile).not.toHaveBeenCalled()
    // The next Replace clears it.
    await user.click(replaceButton())
    expect(within(card('bad')).queryByText(new RegExp(message))).not.toBeInTheDocument()
  })

  it('refuses a file over the size limit with the size message', async () => {
    const { container, user } = await setupInvalid()
    const big = jpg('big.jpg')
    Object.defineProperty(big, 'size', { value: 13 * 1024 * 1024 })
    await user.click(replaceButton())
    await user.upload(picker(container), big)
    expect(within(card('bad')).getByText(/big\.jpg is 13 MB; the maximum is 12 MB/)).toBeVisible()
    expect(api.deleteFile).not.toHaveBeenCalled()
  })

  it('resets the input so the same file can be chosen again', async () => {
    const { container, user } = await setupInvalid()
    const pdf = new File(['x'], 'doc.pdf', { type: 'application/pdf' })
    await user.click(replaceButton())
    await user.upload(picker(container), pdf)
    expect(picker(container).files).toHaveLength(0)
    await user.click(replaceButton())
    await user.upload(picker(container), pdf)
    expect(within(card('bad')).getByText(/doc\.pdf is not a supported/)).toBeVisible()
  })

  it('treats a double click on Replace as one replacement', async () => {
    const { container, user } = await setupInvalid()
    await user.dblClick(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    await screen.findByRole('button', { name: 'Remove good.jpg' })
    expect(api.deleteFile).toHaveBeenCalledTimes(1)
    expect(api.registerFiles).toHaveBeenCalledTimes(1)
  })

  it('says it could not replace a file that is gone when the choice arrives', async () => {
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.click(screen.getByRole('button', { name: 'Remove bad.jpg' }))
    await user.upload(picker(container), jpg('good.jpg'))
    expect(status()).toHaveTextContent('Could not replace bad.jpg')
    expect(api.registerFiles).not.toHaveBeenCalled()
  })

  it('keeps the old card and shows an error when the delete fails', async () => {
    api.deleteFile.mockRejectedValue(new ApiRequestError(500, 'internal_error', 'x'))
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.')
    expect(status()).toHaveTextContent('Could not replace bad.jpg.')
    expect(screen.getByRole('button', { name: 'Remove bad.jpg' })).toBeInTheDocument()
    expect(api.registerFiles).not.toHaveBeenCalled()
  })

  it('sends the focus to the dropzone button when the registration fails', async () => {
    api.registerFiles.mockRejectedValue(new ApiRequestError(500, 'internal_error', 'x'))
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose photos' })).toHaveFocus())
    expect(status()).toHaveTextContent('Could not replace bad.jpg.')
  })

  it('shows the page picker again when a PDF plan is replaced', async () => {
    const plan = serverFile('pl', {
      kind: 'plan',
      filename: 'plan.pdf',
      mime: 'application/pdf',
      status: 'invalid',
      error_code: 'corrupt_file',
    })
    const { container, user } = await setupInvalid([plan, ...photos(3)])
    await user.click(screen.getByRole('button', { name: 'Replace plan.pdf' }))
    expect(picker(container).accept).toBe('application/pdf,image/png,image/jpeg')
    await user.upload(picker(container), new File(['x'], 'new.pdf', { type: 'application/pdf' }))
    expect(await screen.findByRole('radiogroup', { name: 'Plan page' })).toBeInTheDocument()
  })

  it('does not steal the focus when the user moved on while the replace runs', async () => {
    let release: () => void = () => undefined
    api.deleteFile.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    await user.click(screen.getByRole('button', { name: 'Add description' }))
    await user.click(screen.getByLabelText('Description'))
    release()
    await screen.findByRole('listitem', { name: 'good.jpg' })
    await waitFor(() => expect(api.putUpload).toHaveBeenCalled())
    expect(screen.getByLabelText('Description')).toHaveFocus()
  })

  it('locks Replace and Remove of a card while its replace runs', async () => {
    let release: () => void = () => undefined
    api.deleteFile.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    const { container, user } = await setupInvalid()
    await user.click(replaceButton())
    await user.upload(picker(container), jpg('good.jpg'))
    for (const name of ['Replace bad.jpg', 'Remove bad.jpg']) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).toHaveAccessibleDescription(/Replacing/)
    }
    await user.click(screen.getByRole('button', { name: 'Remove bad.jpg' }))
    expect(api.deleteFile).toHaveBeenCalledTimes(1)
    release()
    await screen.findByRole('listitem', { name: 'good.jpg' })
  })

  it('locks Remove while the files are being sent', async () => {
    api.submitProject.mockReturnValue(new Promise(() => undefined))
    const { user } = await setupReady()
    await user.click(sendButton())
    const remove = screen.getByRole('button', { name: 'Remove p1.jpg' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription(/Sending your files/)
    await user.click(remove)
    expect(api.deleteFile).not.toHaveBeenCalled()
  })
})
