import { expect, test } from 'acdev/test'

test('browse and scan the sample workspace, then remove one sample file', async ({ app }) => {
  const window = app!
  const sampleMedia = window.locator('#directories button[data-path="Media"]')
  await expect(sampleMedia).toBeVisible()
  await window.locator('#language').selectOption('zh')
  await expect(window.locator('h1')).toHaveText('磁盘用量分析')
  await sampleMedia.click()
  await expect(window.locator('#directories button[data-path="Media/Footage"]')).toBeVisible()
  await window.locator('#browse-path button').click()
  await window.locator('#scan').click()

  const media = window.locator('#entries tr[data-path="Media"] .file-link')
  await expect(media).toBeVisible()
  await expect(window.locator('#chart')).toBeVisible()
  await expect(window.locator('#legend')).toContainText('%')
  await media.click()

  const recording = window.locator('#entries tr[data-path="Media/field-recording.wav"]')
  const deleteRecording = window.locator('#entries tr[data-path="Media/field-recording.wav"] .delete-file')
  await expect(deleteRecording).toBeVisible()
  const originalSize = await window.locator('#total').textContent()

  await deleteRecording.click()
  await expect(window.locator('#delete-target')).toContainText('field-recording.wav')
  await window.locator('#cancel-delete').click()
  await expect(deleteRecording).toBeVisible()

  await deleteRecording.click()
  await window.locator('#confirm-delete').click()
  await expect(window.locator('#entries tr[data-path="Media/Footage"] .file-link')).toBeVisible()
  await expect(recording).toHaveCount(0)
  await expect(window.locator('#legend li')).toHaveCount(1)
  await expect(window.locator('#legend')).toContainText('100%')
  await expect(window.locator('#total')).not.toHaveText(originalSize!)

  await window.locator('#scan-path button').click()
  await expect(media).toBeVisible()
})
