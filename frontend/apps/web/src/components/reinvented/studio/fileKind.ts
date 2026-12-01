// Pulse, reinvented: whether a picked file is a video. One rule for the whole Studio: it was written out in five
// places that had drifted apart. An .m4v counted as a video where its tools were offered and as a photo where its
// kind was sent, and a .mov, .mp4 or .m4v that the browser gives no type for (some do) was drawn as a broken image.

const VIDEO_NAME = /\.(mp4|mov|webm|m4v)$/i;

/** A video by its type, or by its name when the browser didn't say what it is. */
export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  return file.type.startsWith('video/') || VIDEO_NAME.test(file.name);
}
