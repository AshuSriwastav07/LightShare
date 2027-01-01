import { useCallback, useEffect, useState } from 'react';
import { useTransfer } from '../hooks/useTransfer';
import QrScanner from './QrScanner';
import CodeInput from './CodeInput';
import Stepper from './Stepper';
import TransferView from './TransferView';

export default function ReceivePanel({ active, initialRoom }: { active: boolean; initialRoom: string | null }) {
  const { snapshot, start, reset } = useTransfer();
  const [joined, setJoined] = useState(!!initialRoom);

  const join = useCallback((roomId: string) => {
    setJoined(true);
    start({ role: 'receiver', roomId });
  }, [start]);

  useEffect(() => {
    if (initialRoom) join(initialRoom);
    return reset; // pairs with the join above, including StrictMode's double run
  }, [initialRoom, join, reset]);

  const back = () => {
    if (snapshot?.phase !== 'transferring' && snapshot?.phase !== 'connecting') setJoined(false);
    reset();
  };

  if (joined) {
    if (!snapshot) return null;
    return (
      <div className="space-y-4">
        <Stepper phase={snapshot.phase} />
        <TransferView snapshot={snapshot} direction="received" onReset={back} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {active && <QrScanner onRoom={join} />}
      <CodeInput onRoom={join} />
    </div>
  );
}
