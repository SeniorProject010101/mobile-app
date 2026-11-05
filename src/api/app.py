import argparse
import json
import time
import threading

from websocket import create_connection
from pynput import keyboard


class WebSocketTeleop:
    def __init__(self, url, speed=0.15, turn=0.3):
        self.url = url
        self.speed = speed
        self.turn = turn

        self.pressed = set()
        self.lock = threading.Lock()
        self.running = True

        self.ws = create_connection(url, timeout=5)

        self.ws.send(json.dumps({
            "op": "advertise",
            "topic": "/cmd_vel",
            "type": "geometry_msgs/msg/TwistStamped"
        }))

        print(f"Connected to {url}")

    def on_press(self, key):
        if key == keyboard.Key.esc:
            self.running = False
            return False

        try:
            char = key.char.lower()
        except AttributeError:
            return

        if char in {"w", "a", "s", "d"}:
            with self.lock:
                self.pressed.add(char)

    def on_release(self, key):
        try:
            char = key.char.lower()
        except AttributeError:
            return

        with self.lock:
            self.pressed.discard(char)

    def get_command(self):
        with self.lock:
            keys = self.pressed.copy()

        linear = 0.0
        angular = 0.0

        if "w" in keys:
            linear += self.speed

        if "s" in keys:
            linear -= self.speed

        if "a" in keys:
            angular += self.turn

        if "d" in keys:
            angular -= self.turn

        # Preserve steering direction when reversing.
        # angular.z represents yaw rate, not steering angle.
        if linear < 0:
            angular = -angular

        return linear, angular

    def publish(self, linear, angular):
        message = {
            "op": "publish",
            "topic": "/cmd_vel",
            "msg": {
                "header": {
                    "stamp": {
                        "sec": 0,
                        "nanosec": 0
                    },
                    "frame_id": ""
                },
                "twist": {
                    "linear": {
                        "x": linear,
                        "y": 0.0,
                        "z": 0.0
                    },
                    "angular": {
                        "x": 0.0,
                        "y": 0.0,
                        "z": angular
                    }
                }
            }
        }

        self.ws.send(json.dumps(message))

    def run(self):
        print("\n=== WebSocket Robot Teleop ===")
        print("W/S: Forward / Reverse")
        print("A/D: Left / Right")
        print("Combine keys to drive and steer")
        print("ESC: Exit")
        print("=============================\n")

        listener = keyboard.Listener(
            on_press=self.on_press,
            on_release=self.on_release
        )

        listener.start()

        try:
            while self.running and listener.is_alive():
                linear, angular = self.get_command()

                self.publish(linear, angular)

                print(
                    f"\rSpeed: {linear:+.2f} m/s | "
                    f"Steering: {angular:+.2f} rad/s",
                    end="",
                    flush=True
                )

                time.sleep(0.1)

        except KeyboardInterrupt:
            pass

        finally:
            self.running = False
            listener.stop()

            try:
                self.publish(0.0, 0.0)
            finally:
                self.ws.close()

            print("\nDisconnected. Stop command sent.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()

    parser.add_argument(
        "--url",
        required=True,
        help="WebSocket URL of rosbridge"
    )

    parser.add_argument(
        "--speed",
        type=float,
    )

    parser.add_argument(
        "--turn",
        type=float,
        default=0.3
    )

    args = parser.parse_args()

    if "://" not in args.url:
        args.url = f"ws://{args.url}"

    teleop = WebSocketTeleop(
        url=args.url,
        speed=args.speed,
        turn=args.turn
    )

    teleop.run()