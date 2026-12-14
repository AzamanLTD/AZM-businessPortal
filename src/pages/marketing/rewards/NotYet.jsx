// Store rewards answer 503 until the server's tables are installed. That is
// said as it is: not available yet, which is not the same as an empty program.
import { Clock } from '@/components/icons';
import { Card, CardBody, Empty } from '@/components/instrument';

export function NotYet() {
  return (
    <Card data-testid="rewards-not-yet">
      <CardBody>
        <Empty icon={Clock} title="Store rewards are not available yet" body="Azaman has not switched store rewards on yet. This is not an empty program: nothing can be read or changed until it is." />
      </CardBody>
    </Card>
  );
}
