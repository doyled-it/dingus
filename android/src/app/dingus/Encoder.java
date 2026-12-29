package app.dingus;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** 16-bit PCM to AAC (.m4a), with plain WAV as the fallback if the phone's encoder misbehaves. */
final class Encoder {
    /** Returns true for AAC, false when it had to write WAV. */
    static boolean encode(File pcm, File out, int rate, int channels) throws IOException {
        try {
            aac(pcm, out, rate, channels);
            long want = pcm.length() * 1000 / (2L * channels * rate);
            if (Math.abs(duration(out) - want) < 150 + want / 20) return true;
        } catch (Exception e) {
            android.util.Log.w("Dingus", "AAC failed, writing WAV", e);
        }
        wav(pcm, out, rate, channels);
        return false;
    }

    private static long duration(File f) throws Exception {
        MediaMetadataRetriever m = new MediaMetadataRetriever();
        try {
            m.setDataSource(f.getPath());
            return Long.parseLong(m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
        } finally {
            m.release();
        }
    }

    private static void aac(File pcm, File out, int rate, int channels) throws Exception {
        MediaFormat f = MediaFormat.createAudioFormat("audio/mp4a-latm", rate, channels);
        f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        f.setInteger(MediaFormat.KEY_BIT_RATE, channels == 1 ? 128000 : 192000);
        f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);
        MediaCodec codec = MediaCodec.createEncoderByType("audio/mp4a-latm");
        MediaMuxer mux = null;
        InputStream in = new BufferedInputStream(new FileInputStream(pcm), 65536);
        boolean started = false;
        try {
            codec.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            mux = new MediaMuxer(out.getPath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            int track = -1, frame = 2 * channels;
            long frames = 0, lastPts = -1, deadline = System.nanoTime() + 60000000000L;
            boolean fed = false, done = false;
            while (!done) {
                if (System.nanoTime() > deadline) throw new IOException("Encoder stalled");
                if (!fed) {
                    int i = codec.dequeueInputBuffer(5000);
                    if (i >= 0) {
                        ByteBuffer b = codec.getInputBuffer(i);
                        b.clear();
                        byte[] chunk = new byte[Math.min(b.remaining(), 16384) / frame * frame];
                        int n = 0;
                        for (int r; n < chunk.length && (r = in.read(chunk, n, chunk.length - n)) > 0;) n += r;
                        n -= n % frame;
                        b.put(chunk, 0, n);
                        fed = n < chunk.length;
                        codec.queueInputBuffer(i, 0, n, frames * 1000000L / rate, fed ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0);
                        frames += n / frame;
                    }
                }
                int o = codec.dequeueOutputBuffer(info, 5000);
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    track = mux.addTrack(codec.getOutputFormat());
                    mux.start();
                    started = true;
                } else if (o >= 0) {
                    boolean config = (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0;
                    if (!config && info.size > 0 && started) {
                        ByteBuffer b = codec.getOutputBuffer(o);
                        b.position(info.offset);
                        b.limit(info.offset + info.size);
                        if (info.presentationTimeUs <= lastPts) info.presentationTimeUs = lastPts + 1;
                        lastPts = info.presentationTimeUs;
                        mux.writeSampleData(track, b, info);
                    }
                    done = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    codec.releaseOutputBuffer(o, false);
                }
            }
            mux.stop();
            started = false;
        } finally {
            in.close();
            try { codec.stop(); } catch (IllegalStateException ignored) { }
            codec.release();
            if (mux != null) try { mux.release(); } catch (IllegalStateException ignored) { }
        }
    }

    static void wav(File pcm, File out, int rate, int channels) throws IOException {
        int n = (int) pcm.length();
        ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        h.put("RIFF".getBytes("US-ASCII")).putInt(36 + n).put("WAVEfmt ".getBytes("US-ASCII")).putInt(16).putShort((short) 1)
            .putShort((short) channels).putInt(rate).putInt(rate * channels * 2).putShort((short) (channels * 2)).putShort((short) 16)
            .put("data".getBytes("US-ASCII")).putInt(n);
        OutputStream o = new FileOutputStream(out);
        try {
            o.write(h.array());
            copy(new FileInputStream(pcm), o);
        } finally {
            o.close();
        }
    }

    static void copy(InputStream in, OutputStream out) throws IOException {
        try {
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0;) out.write(b, 0, n);
        } finally {
            in.close();
        }
    }
}
