import asyncio
import base64
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from amazon_transcribe.client import TranscribeStreamingClient
from amazon_transcribe.handlers import TranscriptResultStreamHandler
from amazon_transcribe.model import TranscriptResultStream
import boto3

app = FastAPI()
REGION = "us-east-1"

# --- AWS Clients ---
transcribe_client = TranscribeStreamingClient(region=REGION)
translate_client = boto3.client("translate", region_name=REGION)
polly_client = boto3.client("polly", region_name=REGION)  # NEW: Add Polly client

# NEW: Voice mapping for Polly
VOICE_ID_MAP = {
    "en": "Joanna",
    "es": "Lucia",
    "fr": "Celine",
    "de": "Vicki",
    "it": "Bianca",
    "ja": "Kazuha",
    "ko": "Seoyeon",
    "pt": "Camila",
    "zh": "Zhiyu",
    "hi": "Aditi",
    "ar": "Zeina",
}

def get_translation(text_to_translate, source_lang, target_lang):
    """
    Translates a block of text using AWS Translate.
    """
    simple_source_lang = source_lang.split("-")[0]
    try:
        response = translate_client.translate_text(
            Text=text_to_translate,
            SourceLanguageCode=simple_source_lang,
            TargetLanguageCode=target_lang,
        )
        translated_text = response.get("TranslatedText")
        print(f"Original ({source_lang}): {text_to_translate}")
        print(f"Translated ({target_lang}): {translated_text}")
        return translated_text

    except Exception as e:
        print(f"Error during translation: {e}")
        return None

# NEW: Function to synthesize speech using Polly
def get_speech_audio(text_to_synthesize, target_lang):
    """
    Synthesizes speech using AWS Polly and returns base64-encoded audio.
    """
    voice_id = VOICE_ID_MAP.get(target_lang, "Joanna")
    
    try:
        print(f"Synthesizing speech with voice: {voice_id}")            
        response = polly_client.synthesize_speech(
            Text=text_to_synthesize,
            OutputFormat="mp3",
            VoiceId=voice_id,
            Engine="standard"
        )
        
        audio_stream = response.get("AudioStream")
        if audio_stream:
            audio_bytes = audio_stream.read()
            audio_base64 = base64.b64encode(audio_bytes).decode('utf-8')
            print(f"Successfully synthesized {len(audio_bytes)} bytes of audio")
            return audio_base64
        else:
            print("No audio stream in Polly response")
            return None

    except Exception as e:
        print(f"Error during Polly synthesis: {e}")
        return None

class MyTranscriptResultStreamHandler(TranscriptResultStreamHandler):
    """
    Handler that sends transcripts, translations, AND synthesized audio
    back to the client via WebSocket.
    """
    def __init__(
        self,
        output_stream: TranscriptResultStream,
        ws: WebSocket,
        source_lang: str,
        target_lang: str,
    ):
        super().__init__(output_stream)
        self.websocket = ws
        self.source_lang = source_lang
        self.target_lang = target_lang

    async def handle_transcript_event(self, transcript_event):
        """
        Handles transcript events: transcribe -> translate -> synthesize
        """
        try:
            for result in transcript_event.transcript.results:
                if not result.is_partial:
                    transcript = result.alternatives[0].transcript
                    
                    # Get translation
                    translated_text = get_translation(
                        transcript, self.source_lang, self.target_lang
                    )
                    
                    # NEW: Get synthesized audio
                    audio_base64 = None
                    if translated_text:
                        audio_base64 = get_speech_audio(
                            translated_text, self.target_lang
                        )
                    
                    # Send JSON with source, target, and audio
                    response_data = {
                        "source": transcript,
                        "target": translated_text if translated_text else "Translation failed.",
                        "audio": audio_base64  # NEW: Add audio field
                    }
                    
                    await self.websocket.send_json(response_data)
                    print("Response sent to client")
                    
        except WebSocketDisconnect:
            print("Client disconnected while sending transcript.")
        except Exception as e:
            print(f"Error sending transcript to client: {e}")

@app.websocket("/ws/transcribe/{source_lang}/{target_lang}")
async def websocket_endpoint(ws: WebSocket, source_lang: str, target_lang: str):
    await ws.accept()
    print(f"WebSocket connected: {source_lang} -> {target_lang}")
    
    try:
        stream = await transcribe_client.start_stream_transcription(
            language_code=source_lang, 
            media_encoding="pcm", 
            media_sample_rate_hz=16000
        )
        
        handler = MyTranscriptResultStreamHandler(
            stream.output_stream, ws, source_lang, target_lang
        )
        
        async def send_audio():
            try:
                while True:
                    data = await ws.receive_bytes()
                    await stream.input_stream.send_audio_event(data)
            except WebSocketDisconnect:
                print("WebSocket client disconnected.")
            except Exception as e:
                print(f"Error in send_audio: {e}")
            finally:
                print("Ending Transcribe audio stream.")
                await stream.input_stream.end_stream()
        
        async def read_results():
            try:
                await handler.handle_events()
            except asyncio.CancelledError:
                pass
            except Exception as e:
                print(f"Error in read_results: {e}")
        
        send_task = asyncio.create_task(send_audio())
        read_task = asyncio.create_task(read_results())
        await asyncio.gather(send_task, read_task)
        
    except Exception as e:
        print(f"Error in websocket endpoint: {e}")
    finally:
        print(f"WebSocket closed: {source_lang} -> {target_lang}")