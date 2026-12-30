/**
 * Hearing the others: one audio element per voice, the speaking indicator and
 * what to say when the microphone does not work.
 */
import { Button } from "@nocturne/ui/components/button";
import { useEffect, useRef, useState } from "react";

import type { MicProblem } from "./media";

const problems: Record<MicProblem, string> = {
	denied: "Microphone permission was denied. Allow it for this site in your browser, then turn voice on again.",
	none: "No microphone was found. Plug one in, then turn voice on again.",
	unplugged: "The microphone stopped, as when it is unplugged. Turn voice on to use another.",
	failed: "The microphone did not start. Close other apps that may be using it, then try again.",
	unsupported: "This browser cannot use a microphone here.",
};

export function MicNotice({ problem }: { problem: MicProblem | null }) {
	return problem ? (
		<p role="status" className="text-sm font-semibold">
			{problems[problem]} Chat still works.
		</p>
	) : null;
}

function Voice({ stream, onBlocked, retry }: { stream: MediaStream; onBlocked: () => void; retry: number }) {
	const ref = useRef<HTMLAudioElement>(null);
	const blocked = useRef(onBlocked);
	blocked.current = onBlocked;
	useEffect(() => {
		const audio = ref.current;
		if (!audio) return;
		if (audio.srcObject !== stream) audio.srcObject = stream;
		void audio.play().catch((error: Error) => {
			if (error.name === "NotAllowedError") blocked.current();
		});
	}, [stream, retry]);
	// biome-ignore lint/a11y/useMediaCaption: a live voice call has no captions to give
	return <audio ref={ref} autoPlay data-testid="voice" />;
}

export function Voices({ voices }: { voices: Record<string, MediaStream> }) {
	const [blocked, setBlocked] = useState(false);
	const [retry, setRetry] = useState(0);
	return (
		<>
			{Object.entries(voices).map(([userId, stream]) => (
				<Voice key={userId} stream={stream} retry={retry} onBlocked={() => setBlocked(true)} />
			))}
			{blocked ? (
				<Button
					onClick={() => {
						setBlocked(false);
						setRetry((n) => n + 1);
					}}
				>
					Tap for voice
				</Button>
			) : null}
		</>
	);
}

/** Who is making sound, by the key given. A short hold keeps it from flickering. */
export function useSpeaking(streams: Record<string, MediaStream>) {
	const [speaking, setSpeaking] = useState<string[]>([]);
	const latest = useRef(streams);
	latest.current = streams;
	const signature = Object.entries(streams)
		.map(([key, stream]) => `${key}:${stream.id}`)
		.join();
	useEffect(() => {
		if (!signature || typeof AudioContext === "undefined") return setSpeaking([]);
		const context = new AudioContext();
		void context.resume().catch(() => null);
		const meters = Object.entries(latest.current)
			.filter(([, stream]) => stream.getAudioTracks().length)
			.map(([key, stream]) => {
				const analyser = context.createAnalyser();
				analyser.fftSize = 512;
				context.createMediaStreamSource(stream).connect(analyser);
				return { key, analyser, samples: new Float32Array(analyser.fftSize), until: 0 };
			});
		const timer = setInterval(() => {
			const now = performance.now();
			for (const meter of meters) {
				meter.analyser.getFloatTimeDomainData(meter.samples);
				const power = meter.samples.reduce((sum, x) => sum + x * x, 0) / meter.samples.length;
				if (Math.sqrt(power) > 0.02) meter.until = now + 1500;
			}
			const next = meters.filter((meter) => meter.until > now).map((meter) => meter.key);
			setSpeaking((was) => (was.join() === next.join() ? was : next));
		}, 150);
		return () => {
			clearInterval(timer);
			void context.close().catch(() => null);
		};
	}, [signature]);
	return speaking;
}
