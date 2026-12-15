import type { Job } from '../types';
import { assetUrl } from '../api';

export function MediaPreview({ job }: { job: Job }) {
  if (!job.assets?.length) return null;
  return (
    <div className="preview-list">
      {job.assets.map((a) => {
        const url = assetUrl(a.file);
        if (a.mime.startsWith('image/')) {
          return (
            <a key={a.id} href={url} target="_blank" rel="noreferrer" className="preview-item">
              <img className="preview-img" src={url} alt={job.title} />
            </a>
          );
        }
        if (a.mime.startsWith('video/')) {
          return <video key={a.id} className="preview-video" src={url} controls preload="metadata" />;
        }
        if (a.mime.startsWith('audio/')) {
          return (
            <div key={a.id} className="preview-audio-row">
              <div className="preview-audio-name">{a.name}</div>
              <audio className="preview-audio" src={url} controls preload="metadata" />
            </div>
          );
        }
        return (
          <a key={a.id} href={url} target="_blank" rel="noreferrer" className="preview-file">
            {a.name}
          </a>
        );
      })}
    </div>
  );
}
