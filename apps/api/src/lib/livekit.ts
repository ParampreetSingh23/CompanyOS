import { AccessToken, EgressClient, EncodedFileOutput, EncodedFileType, RoomServiceClient, S3Upload, WebhookReceiver } from 'livekit-server-sdk';
import { env } from '../env';
import { AppError } from './errors';

// All WebRTC work is LiveKit's. This file only mints join tokens and calls LiveKit's server APIs.
const lk = env.livekit;

export const livekitConfigured = Boolean(lk);
export const roomService = lk ? new RoomServiceClient(lk.host, lk.apiKey, lk.apiSecret) : null;
export const webhookReceiver = lk ? new WebhookReceiver(lk.apiKey, lk.apiSecret) : null;
const egress = lk ? new EgressClient(lk.host, lk.apiKey, lk.apiSecret) : null;

function requireLivekit() {
  if (!lk) throw new AppError(503, 'LIVEKIT_NOT_CONFIGURED', 'Video meetings are not configured on this server (set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET).');
  return lk;
}

export async function createJoinToken(room: string, user: { id: string; name: string }, isHost: boolean) {
  const cfg = requireLivekit();
  const token = new AccessToken(cfg.apiKey, cfg.apiSecret, { identity: user.id, name: user.name, ttl: '6h' });
  token.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, roomAdmin: isHost });
  return { token: await token.toJwt(), url: cfg.url };
}

/** Best-effort room control: the room may already be gone, which is fine. */
export async function removeFromRoom(room: string, identity: string) {
  await roomService?.removeParticipant(room, identity).catch(() => undefined);
}
export async function closeRoom(room: string) {
  await roomService?.deleteRoom(room).catch(() => undefined);
}
export async function muteParticipant(room: string, identity: string) {
  requireLivekit();
  const participant = await roomService!.getParticipant(room, identity);
  await Promise.all(participant.tracks.filter((t) => !t.muted && t.type === 0 /* AUDIO */).map((t) => roomService!.mutePublishedTrack(room, identity, t.sid, true)));
}

/** Records the room composite straight into the configured S3 bucket via LiveKit Egress. */
export async function startRecording(room: string, storageKey: string) {
  requireLivekit();
  if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
    throw new AppError(503, 'RECORDING_NOT_CONFIGURED', 'Recording needs S3-compatible storage (S3_BUCKET and credentials).');
  }
  const file = new EncodedFileOutput({
    fileType: EncodedFileType.MP4,
    filepath: storageKey,
    output: {
      case: 's3',
      value: new S3Upload({
        accessKey: env.S3_ACCESS_KEY_ID, secret: env.S3_SECRET_ACCESS_KEY, bucket: env.S3_BUCKET,
        region: env.S3_REGION, endpoint: env.S3_ENDPOINT ?? '', forcePathStyle: env.S3_FORCE_PATH_STYLE,
      }),
    },
  });
  try {
    return await egress!.startRoomCompositeEgress(room, { file }, { layout: 'grid' });
  } catch (err) {
    throw new AppError(502, 'RECORDING_FAILED', `LiveKit could not start the recording: ${(err as Error).message}`);
  }
}
export async function stopRecording(egressId: string) {
  await egress?.stopEgress(egressId).catch(() => undefined);
}
