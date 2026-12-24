export function Banner() {
  useEffect(() => {
    Notification.requestPermission();
  }, []);
  return <button onClick={() => { navigator.vibrate(10); Notification.requestPermission(); }}>Save</button>;
}
