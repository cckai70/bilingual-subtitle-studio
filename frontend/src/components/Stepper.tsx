import React from 'react';
import { Check } from 'lucide-react';

export interface StepItem {
  id: number;
  title: string;
  desc: string;
  done: boolean;
}

interface StepperProps {
  steps: StepItem[];
  currentStep: number;
  onSelectStep: (id: number) => void;
}

export const Stepper: React.FC<StepperProps> = ({ steps, currentStep, onSelectStep }) => {
  return (
    <nav className="stepper-bar" aria-label="工作流步骤">
      {steps.map((step) => {
        const isActive = step.id === currentStep;
        return (
          <button
            key={step.id}
            type="button"
            className={`step-tab ${isActive ? 'active' : ''} ${step.done ? 'done' : ''}`}
            onClick={() => onSelectStep(step.id)}
          >
            <span className="step-num">
              {step.done && !isActive ? <Check size={14} strokeWidth={2.8} /> : step.id}
            </span>
            <span className="step-meta">
              <div className="step-title">{step.title}</div>
              <div className="step-desc">{step.desc}</div>
            </span>
          </button>
        );
      })}
    </nav>
  );
};
