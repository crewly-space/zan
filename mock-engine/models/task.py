
from enum import Enum 
from dataclasses import dataclass


class TaskStatus(Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
    WAITING = "waiting"

@dataclass
class Task:
    id: str
    title: str
    description: str
    status: TaskStatus = TaskStatus.PENDING
    parent_task_id: str | None     =None
    assigned_agent_id: str | None =None
    template_id: str | None =None
    result: str | None =None
    error:str | None =None

    def start(self):
        if self.status == TaskStatus.PENDING:
            self.status = TaskStatus.RUNNING
            return True
        raise ValueError('Task must be pending to start')

    def complete(self, result:str):
        if self.status ==  TaskStatus.RUNNING:
            self.status = TaskStatus.COMPLETED
            self.result = result
            return True
        raise ValueError('Task must be running to complete')
    
    def fail(self, error:str):
        if self.status == TaskStatus.RUNNING:
            self.status = TaskStatus.FAILED
            self.error = error
            return True
        raise ValueError('Task must be running to fail')