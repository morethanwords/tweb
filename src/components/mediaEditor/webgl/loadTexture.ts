import {Middleware} from '@helpers/middleware';
import loadDecodedImage from '@helpers/dom/loadDecodedImage';
import createVideoForDrawing from '@components/mediaEditor/canvas/createVideoForDrawing';
import {MediaType} from '@components/mediaEditor/types';


type LoadTextureArgs = {
  gl: WebGLRenderingContext;
  mediaSrc: string;
  mediaType: MediaType;
  videoTime: number;
  waitToSeek?: boolean;

  middleware?: Middleware;
};

type LoadTextureMedia = {
  width: number;
  height: number;
  image?: HTMLImageElement;
  video?: HTMLVideoElement;
};

type LoadTextureResult = {
  texture: WebGLTexture;
  media: LoadTextureMedia;
};

export async function loadTexture({gl, mediaSrc, mediaType, videoTime, waitToSeek, middleware}: LoadTextureArgs): Promise<LoadTextureResult> {
  let media: LoadTextureMedia;

  if(mediaType === 'image') {
    const image = await loadDecodedImage(mediaSrc);

    media = {
      image,
      width: image.naturalWidth,
      height: image.naturalHeight
    };
  } else {
    const video = await createVideoForDrawing(mediaSrc, {currentTime: videoTime, waitToSeek, middleware});

    media = {
      video,
      width: video.videoWidth,
      height: video.videoHeight
    };
  }

  if(middleware && !middleware() || gl.isContextLost()) return;
  const texture = gl.createTexture();
  if(!texture) return;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // * premultiplied, as the canvas takes what the shader draws: a transparent picture's edges are filtered without
  // * the colour of its invisible pixels, and its half-transparent parts keep their colour (the shader adjusts the
  // * colour itself and premultiplies it again). Kept by the context for the frames of a video, which have no alpha
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media.video || media.image);

  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  return {media, texture};
}
